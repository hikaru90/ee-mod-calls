import type { CallParticipant, Device, EndReason, MediaFailure } from '$lib/calls/call-state'
import type { DeviceKind } from '$lib/calls/devices'
import type { MediaSettings } from '$lib/calls/media-settings'

/**
 * The live call's seam onto the media server (plan/video-calls.md §3). The
 * live implementation wraps `livekit-client` (./livekit-room.ts); component
 * tests use a fake room with fake MediaStreams — never a real server.
 */

export type RoomSignal =
  /** Who is in the room or what they publish changed: read participants() again. */
  | { type: 'participants' }
  | { type: 'reconnecting' }
  | { type: 'reconnected' }
  | { type: 'disconnected'; reason: EndReason }
  /** One of my devices changed outside the page's controls (e.g. the browser's "Stop sharing"). */
  | { type: 'media'; device: Device; on: boolean }
  /** The browser blocks sound until the person interacts with the page: offer startAudio(). */
  | { type: 'audio'; blocked: boolean }

export type CallRoom = {
  connect(url: string, token: string): Promise<void>
  /** Leaves the room (the reason the room reports afterwards is 'hung_up'). */
  disconnect(): Promise<void>
  /** Turns a device on or off; a device that does not turn on throws MediaError. */
  setDevice(device: Device, on: boolean): Promise<void>
  /**
   * Uses this microphone / speaker / camera from now on (LiveKit
   * switchActiveDevice). Before the device is on, it is the one used when it
   * turns on. Throws when the browser refuses (e.g. no setSinkId for speakers).
   */
  switchDevice(kind: DeviceKind, deviceId: string): Promise<void>
  /**
   * Video quality (camera capture resolution) and noise cancellation (the
   * browser's noiseSuppression / echoCancellation / autoGainControl) from now
   * on; a camera or microphone that is on restarts with them.
   */
  applyMedia(settings: MediaSettings): Promise<void>
  /** The device in use for this kind, as far as the room knows (null: not decided yet). */
  activeDevice(kind: DeviceKind): string | null
  /**
   * My own microphone as the room publishes it (the device chosen, muting
   * included); null while it is off. Call transcripts record this track.
   */
  microphoneTrack(): MediaStreamTrack | null
  /**
   * Listens to my microphone while I am muted (the published track is silent
   * then, so this opens the chosen device on its own): `onLevel` gets its
   * loudness 0–1 about ten times a second until the returned stop is called.
   * Nothing is sent to anyone; it only lets the page say "you're muted".
   */
  listenWhileMuted(onLevel: (level: number) => void): Promise<() => void>
  /**
   * The page is visible again (a phone switched back from another app): play
   * remote audio again and restart my microphone if the system ended it
   * (unless I am muted). Resolves whether call sound plays now.
   */
  resume(): Promise<boolean>
  /** Plays remote audio after a click when the browser blocked autoplay. */
  startAudio(): Promise<void>
  participants(): CallParticipant[]
  on(listener: (signal: RoomSignal) => void): () => void
}

/** A device did not turn on; `failure` is the browser's reason, mapped by the room. */
export class MediaError extends Error {
  constructor(
    readonly failure: MediaFailure,
    message: string,
  ) {
    super(message)
    this.name = 'MediaError'
  }
}
