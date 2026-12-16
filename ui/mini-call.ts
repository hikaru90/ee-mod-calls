/**
 * The mini call (wish round 12-16): a call runs in its own tab, so when the
 * person clicks away — another tab, another window, another app — the browser
 * shrinks the call into its picture-in-picture window by itself: the person
 * speaking stays visible, with mute, camera and leave in that window.
 *
 * It is the Media Session's "enterpictureinpicture" action (the browser calls
 * it when the tab is left while it plays a call), plus the conference actions
 * togglemicrophone / togglecamera / hangup that the PiP window shows as
 * buttons. A browser without them simply has no mini call; nothing here is
 * pretended. Pure wiring: the call view hands in what to do.
 */

export type MiniCallHandlers = {
  /** The video to show small: the person speaking (or the main tile). Null → no mini call now. */
  video: () => HTMLVideoElement | null
  toggleMicrophone: () => void
  toggleCamera: () => void
  hangUp: () => void
}

type ConferenceSession = MediaSession & {
  setMicrophoneActive?: (active: boolean) => void
  setCameraActive?: (active: boolean) => void
}

const ACTIONS = ['enterpictureinpicture', 'togglemicrophone', 'togglecamera', 'hangup'] as const

function setAction(session: MediaSession, action: (typeof ACTIONS)[number], fn: (() => void) | null) {
  try {
    session.setActionHandler(action as MediaSessionAction, fn)
  } catch {
    // This browser does not know the action: it has no button/auto-PiP for it.
  }
}

/** Register the mini call; returns { sync, dispose }. sync tells the PiP buttons the mic/camera state. */
export function registerMiniCall(nav: Navigator, doc: Document, h: MiniCallHandlers) {
  const session = (nav.mediaSession ?? null) as ConferenceSession | null
  if (!session) return { sync: () => {}, dispose: () => {} }

  setAction(session, 'enterpictureinpicture', () => {
    const video = h.video()
    if (!video || doc.pictureInPictureElement === video) return
    void video.requestPictureInPicture().catch(() => {
      // Refused (no video yet, or the browser said no): the call tab stays as it is.
    })
  })
  setAction(session, 'togglemicrophone', h.toggleMicrophone)
  setAction(session, 'togglecamera', h.toggleCamera)
  setAction(session, 'hangup', h.hangUp)

  return {
    sync(mic: boolean, camera: boolean) {
      session.setMicrophoneActive?.(mic)
      session.setCameraActive?.(camera)
    },
    dispose() {
      for (const a of ACTIONS) setAction(session, a, null)
      if (doc.pictureInPictureElement) void doc.exitPictureInPicture().catch(() => {})
    },
  }
}

/** The tile to show small: the emphasised speaker, else the main stage tile, else anyone else's video. */
export function miniCallVideo(stage: ParentNode | null): HTMLVideoElement | null {
  if (!stage) return null
  return (
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"][data-speaker="true"] video') ??
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"][data-local="false"] video') ??
    stage.querySelector<HTMLVideoElement>('[data-testid="call-tile"] video')
  )
}
