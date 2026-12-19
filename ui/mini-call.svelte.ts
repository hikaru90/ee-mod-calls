import { m } from './m'

/**
 * The mini call (wish round 12-16; everyone in it since 12-19): a call runs
 * in its own tab, and the mini call keeps it in a small always-on-top window
 * while the person works elsewhere — everyone in the call, not only who
 * speaks, with mute, camera and hang up.
 *
 * When it opens:
 *   - on its own when the person switches to ANOTHER TAB of the same browser
 *     window while in the call. That is the Media Session's
 *     `enterpictureinpicture` action, and the browser (Chrome, Edge) decides
 *     when to call it: only on a tab switch, only while the page uses the
 *     camera or microphone, and only while the site's "Automatic
 *     picture-in-picture" permission is not blocked. Switching to another app
 *     or another browser window never calls it — the browser's rule;
 *   - from the "Mini window" button in the call's controls, any time in the
 *     call (`toggle`), which covers the app / window switch.
 *
 * What it shows:
 *   - Document Picture-in-Picture (Chrome, Edge): a real small page; `render`
 *     mounts the mini call (mini-call-window.svelte) into it — every tile, the
 *     speaker ringed.
 *   - A browser with only video picture-in-picture (Safari): it can only
 *     shrink ONE <video>, so it shows the speaker's video (`video`), and the
 *     window's own buttons mute, turn the camera and hang up (the conference
 *     actions below). No video on (all cameras off) → it says so.
 *   - Neither (Firefox): no mini call; `supported` is false and there is no
 *     button.
 *
 * Until 12-19 only the video path existed, which is why it "sometimes worked":
 * nothing happened when no camera was on, a refused request was swallowed,
 * and the window closed by itself whenever the layout re-rendered the tile it
 * had picked (someone joined or shared a screen).
 */

export type MiniCallHandlers = {
  /** Mounts the mini call into the Document Picture-in-Picture window's body; returns its unmount. */
  render: (target: HTMLElement) => () => void
  /** The video-only path: the video to show small (the speaker's); null → no video is on. */
  video: () => HTMLVideoElement | null
  /** The mini window's title (the call's title). */
  title: () => string
  toggleMicrophone: () => void
  toggleCamera: () => void
  hangUp: () => void
}

type DocumentPip = { requestWindow(options: { width: number; height: number }): Promise<Window> }

type ConferenceSession = {
  setActionHandler(action: string, fn: (() => void) | null): void
  setMicrophoneActive?: (active: boolean) => void
  setCameraActive?: (active: boolean) => void
}

export type MiniCallEnv = {
  /** window.documentPictureInPicture; null where the browser has none. */
  documentPip: DocumentPip | null
  /** navigator.mediaSession; null where the browser has none. */
  session: ConferenceSession | null
  /** The call tab's document: its stylesheets + theme go into the mini window; its video picture-in-picture. */
  doc: Document
}

/** The mini window's first size; the browser remembers one the person chose. */
export const MINI_SIZE = { width: 480, height: 300 }

const ACTIONS = ['enterpictureinpicture', 'togglemicrophone', 'togglecamera', 'hangup'] as const
type Action = (typeof ACTIONS)[number]

export class MiniCall {
  #supported = $state(false)
  #open = $state(false)
  #problem = $state<string | null>(null)

  readonly #h: MiniCallHandlers
  #env: MiniCallEnv | null = null
  /** The actions this browser took (setActionHandler throws on one it does not know). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never rendered
  #armed = new Set<Action>()
  #win: Window | null = null
  #unmount: (() => void) | null = null
  #opening = false

  constructor(handlers: MiniCallHandlers) {
    this.#h = handlers
  }

  /** This browser can show a mini call (the button shows). */
  get supported() {
    return this.#supported
  }
  /** The mini window is open. */
  get open() {
    return this.#open
  }
  /** Opening it failed or had nothing to show, in words; null while fine. */
  get problem() {
    return this.#problem
  }

  /** In the browser, on mount. */
  connect(env: MiniCallEnv): void {
    this.#env = env
    const videoPip = 'pictureInPictureEnabled' in env.doc && env.doc.pictureInPictureEnabled
    this.#supported = env.documentPip !== null || videoPip
  }

  /**
   * On every change of the call (ActiveCall.subscribe): in it, the browser may
   * open the mini call and its buttons show my mic + camera; out of it, no
   * more, and an open mini window closes.
   */
  sync(inCall: boolean, mic: boolean, camera: boolean): void {
    const session = this.#env?.session
    if (!inCall) {
      this.#disarm()
      this.close()
      return
    }
    this.#arm()
    session?.setMicrophoneActive?.(mic)
    session?.setCameraActive?.(camera)
  }

  /** The button: open the mini call, or close it when open. */
  toggle(): Promise<void> {
    if (this.#open) {
      this.close()
      return Promise.resolve()
    }
    return this.popOut()
  }

  /** Open the mini call (needs a click, or the browser's own call on a tab switch). */
  async popOut(): Promise<void> {
    const env = this.#env
    if (!env || this.#open || this.#opening) return
    this.#problem = null
    this.#opening = true
    try {
      if (env.documentPip) await this.#openWindow(env.documentPip, env.doc)
      else await this.#openVideo()
    } catch (err) {
      console.error('[calls] opening the mini call failed', err)
      this.#problem = m.calls_mini_failed({ error: err instanceof Error ? err.message : String(err) })
    } finally {
      this.#opening = false
    }
  }

  /** Close the mini call (the call goes on in its tab). */
  close(): void {
    const win = this.#win
    this.#teardown()
    if (win) win.close()
    else if (this.#env?.doc.pictureInPictureElement)
      this.#env.doc.exitPictureInPicture().catch((err: unknown) => console.error('[calls] closing the mini call failed', err))
  }

  dismissProblem(): void {
    this.#problem = null
  }

  /** The call view went away: no action left registered, no window left open. */
  disconnect(): void {
    this.#disarm()
    this.close()
    this.#env = null
  }

  async #openWindow(pip: DocumentPip, from: Document) {
    const win = await pip.requestWindow(MINI_SIZE)
    this.#win = win
    this.#open = true
    win.addEventListener('pagehide', this.#onGone, { once: true })
    copyLook(from, win.document)
    win.document.title = this.#h.title()
    this.#unmount = this.#h.render(win.document.body)
  }

  async #openVideo() {
    const video = this.#h.video()
    if (!video) {
      this.#problem = m.calls_mini_no_video()
      return
    }
    await video.requestPictureInPicture()
    this.#open = true
    video.addEventListener('leavepictureinpicture', this.#onGone, { once: true })
  }

  readonly #onGone = () => this.#teardown()

  #teardown() {
    const unmount = this.#unmount
    this.#unmount = null
    this.#win?.removeEventListener('pagehide', this.#onGone)
    this.#win = null
    this.#open = false
    unmount?.()
  }

  readonly #handlers: Record<Action, () => void> = {
    enterpictureinpicture: () => void this.popOut(),
    togglemicrophone: () => this.#h.toggleMicrophone(),
    togglecamera: () => this.#h.toggleCamera(),
    hangup: () => this.#h.hangUp(),
  }

  #arm() {
    const session = this.#env?.session
    if (!session || this.#armed.size > 0) return
    for (const a of ACTIONS) {
      try {
        session.setActionHandler(a, this.#handlers[a])
        this.#armed.add(a)
      } catch {
        // This browser does not know the action (setActionHandler throws): it offers no such button.
      }
    }
  }

  #disarm() {
    const session = this.#env?.session
    for (const a of this.#armed) session?.setActionHandler(a, null)
    this.#armed.clear()
  }
}

/** The Document Picture-in-Picture window starts empty: it gets the app's stylesheets and the page's theme. */
function copyLook(from: Document, to: Document) {
  for (const attr of Array.from(from.documentElement.attributes))
    to.documentElement.setAttribute(attr.name, attr.value)
  for (const sheet of Array.from(from.styleSheets)) {
    let rules: CSSRuleList | null = null
    try {
      rules = sheet.cssRules
    } catch {
      // A stylesheet from another origin (a web font) cannot be read: the window links it instead.
    }
    if (rules) {
      const style = to.createElement('style')
      style.textContent = Array.from(rules, (r) => r.cssText).join('\n')
      to.head.append(style)
    } else if (sheet.href) {
      const link = to.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      to.head.append(link)
    }
  }
  to.body.style.margin = '0'
  to.body.style.overflow = 'hidden'
}

/** The browser's side (read on mount — never during SSR). */
export function browserMiniCallEnv(): MiniCallEnv {
  return {
    documentPip:
      'documentPictureInPicture' in window
        ? (window as unknown as { documentPictureInPicture: DocumentPip }).documentPictureInPicture
        : null,
    session: 'mediaSession' in navigator ? (navigator.mediaSession as unknown as ConferenceSession) : null,
    doc: document,
  }
}

/** The video-only path's tile: the emphasised speaker, else another person's video, else any video. */
export function miniCallVideo(stage: ParentNode | null): HTMLVideoElement | null {
  if (!stage) return null
  return (
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"][data-speaker="true"] video') ??
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"][data-local="false"] video') ??
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"] video')
  )
}
