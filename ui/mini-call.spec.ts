import { describe, expect, it, vi } from 'vitest'
import { MINI_SIZE, MiniCall, type MiniCallEnv } from './mini-call.svelte'

/** A document just big enough for the mini window's setup (styles + theme copied in). */
function fakeDoc(o: { videoPip?: boolean } = {}) {
  const appended: unknown[] = []
  return {
    pictureInPictureEnabled: o.videoPip ?? false,
    pictureInPictureElement: null,
    exitPictureInPicture: vi.fn(async () => {}),
    head: { append: (n: unknown) => appended.push(n) },
    body: { style: {} as Record<string, string> },
    documentElement: { attributes: [{ name: 'class', value: 'dark' }], setAttribute: vi.fn() },
    styleSheets: [{ cssRules: [{ cssText: '.a{color:red}' }], href: null }],
    createElement: () => ({}) as Record<string, unknown>,
    title: '',
    appended,
  }
}

function fakeWindow() {
  const listeners: Record<string, () => void> = {}
  return {
    document: fakeDoc(),
    close: vi.fn(),
    addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
    removeEventListener: vi.fn(),
    fire: (type: string) => listeners[type]?.(),
  }
}

function setup(o: { documentPip?: boolean; videoPip?: boolean; fail?: Error; video?: HTMLVideoElement | null } = {}) {
  const win = fakeWindow()
  const requestWindow = vi.fn(async () => {
    if (o.fail) throw o.fail
    return win as unknown as Window
  })
  const actions = new Map<string, (() => void) | null>()
  const session = {
    setActionHandler: vi.fn((a: string, fn: (() => void) | null) => void actions.set(a, fn)),
    setMicrophoneActive: vi.fn(),
    setCameraActive: vi.fn(),
  }
  const env: MiniCallEnv = {
    documentPip: o.documentPip === false ? null : { requestWindow },
    session,
    doc: fakeDoc({ videoPip: o.videoPip }) as unknown as Document,
  }
  const unmount = vi.fn()
  const h = {
    render: vi.fn(() => unmount),
    video: vi.fn(() => o.video ?? null),
    title: () => 'Weekly',
    toggleMicrophone: vi.fn(),
    toggleCamera: vi.fn(),
    hangUp: vi.fn(),
  }
  const mini = new MiniCall(h)
  mini.connect(env)
  return { mini, win, requestWindow, actions, session, h, unmount }
}

describe('the mini call: everyone in a small window on top (wish 12-16, everyone 12-19)', () => {
  it('in the call: the tab switch action and the window buttons are registered, mic + camera told', () => {
    const { mini, actions, session, h } = setup()
    mini.sync(true, false, true)
    mini.sync(true, false, true)
    expect(session.setActionHandler).toHaveBeenCalledTimes(4)
    actions.get('togglemicrophone')!()
    actions.get('togglecamera')!()
    actions.get('hangup')!()
    expect(h.toggleMicrophone).toHaveBeenCalledOnce()
    expect(h.toggleCamera).toHaveBeenCalledOnce()
    expect(h.hangUp).toHaveBeenCalledOnce()
    expect(session.setMicrophoneActive).toHaveBeenCalledWith(false)
    expect(session.setCameraActive).toHaveBeenCalledWith(true)
  })

  it('switching tabs opens a window with everyone in it (Document Picture-in-Picture)', async () => {
    const { mini, actions, requestWindow, h, win } = setup()
    mini.sync(true, true, true)
    actions.get('enterpictureinpicture')!()
    await vi.waitFor(() => expect(mini.open).toBe(true))
    expect(requestWindow).toHaveBeenCalledWith(MINI_SIZE)
    expect(h.render).toHaveBeenCalledWith(win.document.body)
    expect(h.video).not.toHaveBeenCalled()
    expect(win.document.title).toBe('Weekly')
    expect(win.document.appended).toHaveLength(1)
  })

  it('the window closing (back to the tab) unmounts the mini call', async () => {
    const { mini, win, unmount } = setup()
    await mini.popOut()
    win.fire('pagehide')
    expect(mini.open).toBe(false)
    expect(unmount).toHaveBeenCalledOnce()
  })

  it('leaving the call closes the window and clears every action', async () => {
    const { mini, win, unmount, actions } = setup()
    mini.sync(true, true, true)
    await mini.popOut()
    mini.sync(false, false, false)
    expect(win.close).toHaveBeenCalled()
    expect(unmount).toHaveBeenCalledOnce()
    expect(mini.open).toBe(false)
    expect([...actions.values()].every((fn) => fn === null)).toBe(true)
  })

  it('the button toggles: open, then close', async () => {
    const { mini, win } = setup()
    await mini.toggle()
    expect(mini.open).toBe(true)
    await mini.toggle()
    expect(mini.open).toBe(false)
    expect(win.close).toHaveBeenCalled()
  })

  it('a refused window says why', async () => {
    const { mini } = setup({ fail: new Error('NotAllowedError') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mini.popOut()
    expect(mini.open).toBe(false)
    expect(mini.problem).toContain('NotAllowedError')
    mini.dismissProblem()
    expect(mini.problem).toBeNull()
  })

  it('a browser with only video picture-in-picture shrinks the speaker video', async () => {
    const video = {
      requestPictureInPicture: vi.fn(async () => ({})),
      addEventListener: vi.fn(),
    } as unknown as HTMLVideoElement
    const { mini } = setup({ documentPip: false, videoPip: true, video })
    expect(mini.supported).toBe(true)
    await mini.popOut()
    expect(video.requestPictureInPicture).toHaveBeenCalledOnce()
    expect(mini.open).toBe(true)
  })

  it('…and says so when no camera is on, instead of doing nothing', async () => {
    const { mini } = setup({ documentPip: false, videoPip: true, video: null })
    await mini.popOut()
    expect(mini.open).toBe(false)
    expect(mini.problem).not.toBeNull()
  })

  it('a browser with neither: not supported, no button', () => {
    const { mini } = setup({ documentPip: false, videoPip: false })
    expect(mini.supported).toBe(false)
  })
})
