import { describe, expect, it, vi } from 'vitest'
import { registerMiniCall } from './mini-call'

describe('the mini call (wish 12-16)', () => {
  it('clicking away shrinks the call into picture-in-picture; its buttons mute, turn the camera and leave', () => {
    const handlers = new Map<string, (() => void) | null>()
    const session = {
      setActionHandler: (a: string, fn: (() => void) | null) => handlers.set(a, fn),
      setMicrophoneActive: vi.fn(),
      setCameraActive: vi.fn(),
    }
    const video = { requestPictureInPicture: vi.fn(() => Promise.resolve()) } as unknown as HTMLVideoElement
    const h = { video: () => video, toggleMicrophone: vi.fn(), toggleCamera: vi.fn(), hangUp: vi.fn() }
    const doc = { pictureInPictureElement: null, exitPictureInPicture: vi.fn() } as unknown as Document
    const mini = registerMiniCall({ mediaSession: session } as unknown as Navigator, doc, h)

    handlers.get('enterpictureinpicture')!()
    expect(video.requestPictureInPicture).toHaveBeenCalledOnce()
    handlers.get('togglemicrophone')!()
    handlers.get('togglecamera')!()
    handlers.get('hangup')!()
    expect(h.toggleMicrophone).toHaveBeenCalledOnce()
    expect(h.toggleCamera).toHaveBeenCalledOnce()
    expect(h.hangUp).toHaveBeenCalledOnce()

    mini.sync(false, true)
    expect(session.setMicrophoneActive).toHaveBeenCalledWith(false)
    expect(session.setCameraActive).toHaveBeenCalledWith(true)

    mini.dispose()
    expect([...handlers.values()].every((fn) => fn === null)).toBe(true)
  })
})
