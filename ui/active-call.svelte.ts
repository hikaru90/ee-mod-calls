import {
  callReducer,
  initialCallState,
  withOwnName,
  type CallEvent,
  type CallParticipant,
  type CallViewState,
  type Device,
} from './call-state'
import { problemOf, type CallDto, type CallsClient } from '../published/client'
import {
  DEVICE_KINDS,
  deviceOptions,
  emptyDeviceLists,
  readRemembered,
  forget,
  remember,
  selectedDevice,
  type DeviceInfo,
  type DeviceKind,
  type DeviceLists,
  type DeviceStorage,
} from '../published/devices'
import { DEFAULT_MEDIA, readMedia, saveMedia, type MediaSettings } from './media-settings'
import { m } from './m'
import { STALE_MICROPHONE_NOTE } from 'eigen-sdk/official/ui'
import { nextSpeaker } from './layout'
import { MediaError, type CallRoom, type RoomSignal } from './room'

/**
 * The live call of one call tab. A call always runs in its own browser tab
 * (call-tab.ts; owner, 2026-11-16): the call page owns ONE ActiveCall, and
 * the tab cannot be navigated away from while the call is live, so the main
 * instance stays clean. (Before, the nucleus layout owned it and a docked
 * mini call followed the person around the app — Contribute round 4.)
 *
 * The call ends only by: the hang-up button (hangUp), the tab closing or
 * being left (a pagehide that is not persisted → keepalive hang-up; a phone switching apps keeps the call), the call page going away
 * (close), or the call ending on the server. One call at a time in a tab:
 * opening another while in one is refused ('busy'); across tabs, the call
 * tab tells the others (call-presence.svelte.ts, fed by subscribe).
 *
 * Media goes through the injected CallRoom (LiveKit in the app, a fake in
 * specs); the browser bits (window, mediaDevices, storage) come from `env`,
 * read when a call starts — never during SSR.
 */

export type MediaDevicesLike = {
  enumerateDevices(): Promise<DeviceInfo[]>
  addEventListener(type: 'devicechange', fn: () => void): void
  removeEventListener(type: 'devicechange', fn: () => void): void
}

/** What the call needs of a PageTransitionEvent: persisted = kept in the back/forward cache, not left. */
export type PageHide = { persisted: boolean }

export type CallEnv = {
  win: {
    addEventListener(type: 'pagehide', fn: (e: PageHide) => void): void
    removeEventListener(type: 'pagehide', fn: (e: PageHide) => void): void
  }
  /** The page's visibility (a phone switching apps hides it, coming back shows it). */
  doc: {
    readonly visibilityState: 'visible' | 'hidden'
    addEventListener(type: 'visibilitychange', fn: () => void): void
    removeEventListener(type: 'visibilitychange', fn: () => void): void
  }
  /** The system's media controls (navigator.mediaSession); null where the browser has none. */
  mediaSession: { show(title: string): void; clear(): void } | null
  /** A screen wake lock; request resolves its release. null where the browser has none. */
  wakeLock: { request(): Promise<() => Promise<void>> } | null
  /** null: this browser offers no media devices API (e.g. not a secure context). */
  media: MediaDevicesLike | null
  storage: DeviceStorage
  /** The browser can route call sound to a chosen speaker (HTMLMediaElement.setSinkId). */
  canChooseSpeaker: boolean
  canShareScreen: boolean
}

export type ActiveCallDeps = {
  client: Pick<CallsClient, 'accept' | 'token' | 'hangup' | 'get'>
  createRoom: () => Promise<CallRoom>
  env: () => CallEnv
}

export type OpenResult = 'joining' | 'here' | 'busy'

export type StartWith = { microphone: boolean; camera: boolean }

/** Loudness (0–1, micLevelFromSamples) that counts as speaking into a muted microphone. */
export const MUTED_SPEECH_LEVEL = 0.12
/** Speaking this long while muted shows "You're muted". */
export const MUTED_SPEECH_MS = 500
/** Silence this long hides it again. */
export const MUTED_SILENCE_MS = 2500

type Selected = Record<DeviceKind, string | null>
const noneSelected = (): Selected => ({ audioinput: null, audiooutput: null, videoinput: null })

export class ActiveCall {
  #call = $state<CallDto | null>(null)
  #s = $state<CallViewState>(initialCallState)
  #participants = $state<CallParticipant[]>([])
  #audioBlocked = $state(false)
  /** The call as the server ended it (shown after LiveKit closed the room). */
  #finalState = $state<CallDto['state'] | null>(null)
  #speaker = $state<string | null>(null)
  #devices = $state<DeviceLists>(emptyDeviceLists())
  #selected = $state<Selected>(noneSelected())
  #deviceProblem = $state<string | null>(null)
  #media = $state<MediaSettings>({ ...DEFAULT_MEDIA })
  #canChooseSpeaker = $state(false)
  #canShareScreen = $state(false)
  #mutedButSpeaking = $state(false)
  /** From my join token: the company's noise suppression (admins switch it) and whether I may mute others. */
  #company = $state<{ noiseSuppression: boolean; moderator: boolean }>({ noiseSuppression: true, moderator: false })

  readonly #deps: ActiveCallDeps
  #env: CallEnv | null = null
  #me = ''
  /** Which devices turn on once connected (a guest's choice on the preview; otherwise both). */
  #startWith: StartWith = { microphone: true, camera: true }
  #room: CallRoom | null = null
  #unsubscribe = () => {}
  /** Each join gets a number; a join that is no longer the current one stops (hung up mid-join). */
  #attempt = 0
  /** /hangup was sent for the current call: never twice. */
  #hungUp = false
  #listening = false
  /** Releases the screen wake lock (null: none held). */
  #releaseWakeLock: (() => Promise<void>) | null = null
  /** Stops listening to my muted microphone (null: not listening). */
  #stopMutedListen: (() => void) | null = null
  /** Bumped on every start/stop, so a listen that resolves late is stopped at once. */
  #mutedListenTurn = 0
  #loudSince: number | null = null
  /** A resume() runs (and another was asked for meanwhile). */
  #resuming = false
  #resumeAgain = false
  #quietSince: number | null = null
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- subscriber callbacks are never rendered
  #listeners = new Set<() => void>()

  constructor(deps: ActiveCallDeps) {
    this.#deps = deps
  }

  get call() {
    return this.#call
  }
  get state() {
    return this.#s
  }
  get participants() {
    return this.#participants
  }
  get audioBlocked() {
    return this.#audioBlocked
  }
  get finalState() {
    return this.#finalState
  }
  /** The remote person speaking now (or last), emphasised in the grid. */
  get speaker() {
    return this.#speaker
  }
  /** Video quality and noise cancellation, as this browser remembers them. */
  get media() {
    return this.#media
  }
  /** The company lets microphones run noise suppression (wish 94e80c70: admins can switch it off for everyone). */
  get companyNoiseSuppression() {
    return this.#company.noiseSuppression
  }
  /** I am an admin in this call: I may mute others (calls.mute). */
  get moderator() {
    return this.#company.moderator
  }
  get devices() {
    return this.#devices
  }
  get selected() {
    return this.#selected
  }
  /** A device that did not switch, in words; null while fine. */
  get deviceProblem() {
    return this.#deviceProblem
  }
  get canChooseSpeaker() {
    return this.#canChooseSpeaker
  }
  get canShareScreen() {
    return this.#canShareScreen
  }
  /** My microphone is muted and I have been speaking into it: show "You're muted". */
  get mutedButSpeaking() {
    return this.#mutedButSpeaking
  }
  /** Joining or in the call (not ended, not failed). */
  get inCall() {
    const p = this.#s.phase
    return this.#call !== null && (p === 'connecting' || p === 'connected' || p === 'reconnecting')
  }

  /** Called after every change of the call or its phase (call presence across tabs — no effect needed). */
  subscribe(fn: () => void): () => void {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  /**
   * The call page asks to show this call. In it already → 'here'; in another
   * one → 'busy' (nothing changes); otherwise it joins this one.
   */
  open(
    call: CallDto,
    me: string,
    startWith: StartWith = { microphone: true, camera: true },
  ): OpenResult {
    if (this.inCall && this.#call) return this.#call.id === call.id ? 'here' : 'busy'
    this.#forget()
    this.#call = call
    this.#me = me
    this.#startWith = startWith
    this.#notify()
    void this.#join()
    return 'joining'
  }

  /** The hang-up button: leave the room and tell the server. */
  hangUp(): Promise<void> {
    return this.#leave(false)
  }

  /** Join the same call again after a lost connection or a problem. */
  rejoin(): void {
    const call = this.#call
    if (!call || this.inCall) return
    this.#detachRoom()
    this.#dispatch({ type: 'retry' })
    this.#hungUp = false
    this.#finalState = null
    void this.#join()
  }

  /**
   * A newer view of this call from the server (the call feed, a refresh, a
   * transcription switch): when someone answered (the call's clock), who is
   * transcribed. Another call's view is ignored.
   */
  update(call: CallDto): void {
    if (this.#call?.id !== call.id) return
    this.#call = call
    this.#notify()
  }

  /** Ask the server for this call now (a guest has no call feed). */
  async refresh(): Promise<void> {
    const call = this.#call
    if (!call) return
    this.update(await this.#deps.client.get(call.id))
  }

  /** My microphone as the room publishes it; null while it is off or I am in no room. */
  microphoneTrack(): MediaStreamTrack | null {
    return this.#room ? this.#room.microphoneTrack() : null
  }

  /** Forget a call that is over (its view was closed). A live call stays. */
  release(): void {
    if (!this.inCall) this.#forget()
  }

  /** The nucleus layout went away: leave like closing the tab. */
  close(): void {
    void this.#leave(true)
  }

  async turn(device: Device, on: boolean): Promise<void> {
    const room = this.#room
    if (!room) return
    try {
      await room.setDevice(device, on)
      this.#dispatch({ type: 'media', device, on })
    } catch (err) {
      if (err instanceof MediaError)
        this.#dispatch({ type: 'media_failed', device, failure: err.failure, detail: err.message })
      else
        this.#dispatch({
          type: 'media_failed',
          device,
          failure: 'other',
          detail: err instanceof Error ? err.message : String(err),
        })
    }
    if (device === 'microphone') this.#syncMutedListen()
    if (on && device !== 'screen') await this.refreshDevices()
  }

  /** The "You're muted" hint was clicked: unmute. */
  unmuteFromHint(): Promise<void> {
    this.#mutedButSpeaking = false
    return this.turn('microphone', true)
  }

  /** Use this microphone / speaker / camera from now on, and remember it for this browser. */
  async chooseDevice(kind: DeviceKind, id: string): Promise<void> {
    const room = this.#room
    if (!room || !this.#env) return
    if (kind === 'audiooutput' && !this.#canChooseSpeaker) return
    this.#deviceProblem = null
    try {
      await room.switchDevice(kind, id)
    } catch (err) {
      const label = this.#devices[kind].find((d) => d.id === id)?.label ?? id
      const error = err instanceof Error ? err.message : String(err)
      this.#deviceProblem =
        kind === 'audioinput'
          ? m.calls_device_switch_failed_audioinput({ label, error })
          : kind === 'audiooutput'
            ? m.calls_device_switch_failed_audiooutput({ label, error })
            : m.calls_device_switch_failed_videoinput({ label, error })
      return
    }
    this.#selected = { ...this.#selected, [kind]: id }
    try {
      remember(this.#env.storage, kind, id)
    } catch (err) {
      console.error('[calls] remembering the call device failed', err)
    }
  }

  /** Change video quality and/or noise cancellation: applied to the room now, remembered for this browser. */
  async setMedia(patch: Partial<MediaSettings>): Promise<void> {
    const room = this.#room
    if (!room || !this.#env) return
    this.#deviceProblem = null
    const next = { ...this.#media, ...patch }
    try {
      await room.applyMedia(next, { noiseSuppression: this.#company.noiseSuppression })
    } catch (err) {
      this.#deviceProblem = m.calls_device_quality_failed({
        error: err instanceof Error ? err.message : String(err),
      })
      return
    }
    this.#media = next
    try {
      saveMedia(this.#env.storage, patch)
    } catch (err) {
      console.error('[calls] remembering the call media settings failed', err)
    }
  }

  /** An admin switched the company's noise suppression (calls.settings_set): my microphone takes it now. */
  async companyNoiseChanged(on: boolean): Promise<void> {
    this.#company = { ...this.#company, noiseSuppression: on }
    const room = this.#room
    if (!room) return
    try {
      await room.applyMedia(this.#media, { noiseSuppression: on })
    } catch (err) {
      this.#deviceProblem = m.calls_device_quality_failed({
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  /** Read the device lists again (on devicechange, after a device turned on). */
  async refreshDevices(): Promise<void> {
    const media = this.#env?.media
    if (!media) return
    let infos: DeviceInfo[]
    try {
      infos = await media.enumerateDevices()
    } catch (err) {
      console.error('[calls] listing media devices failed', err)
      this.#deviceProblem = m.calls_device_list_failed({
        error: err instanceof Error ? err.message : String(err),
      })
      return
    }
    const lists = deviceOptions(infos)
    const room = this.#room
    const selected = noneSelected()
    for (const kind of DEVICE_KINDS)
      selected[kind] = selectedDevice(lists[kind], room ? room.activeDevice(kind) : null)
    this.#devices = lists
    this.#selected = selected
  }

  dismissNotice(device: Device): void {
    this.#dispatch({ type: 'dismiss_notice', device })
  }

  dismissDeviceProblem(): void {
    this.#deviceProblem = null
  }

  startAudio(): void {
    this.#room
      ?.startAudio()
      .catch((err: unknown) => console.error('[calls] starting audio failed', err))
  }

  // ── internals ────────────────────────────────────────────────────────────

  /** Leaving the page ends the call; a page kept in the back/forward cache (persisted) is not left. */
  readonly #onPageHide = (e: PageHide) => {
    if (!e.persisted) void this.#leave(true)
  }
  /** Back from another app: sound, microphone and wake lock again. */
  readonly #onVisibility = () => {
    if (this.#env?.doc.visibilityState !== 'visible') return
    this.#resumeMedia()
    this.#holdWakeLock()
  }

  /** The page is back, or the system gave the media back (a phone call ended): sound, video and my devices play again. */
  #resumeMedia() {
    if (this.#env?.doc.visibilityState !== 'visible') return
    const room = this.#room
    if (!room || this.#s.phase !== 'connected') return
    // One resume at a time (focus, a paused <audio> and the audio session can all fire at once); a
    // request while one runs runs once more after it.
    if (this.#resuming) {
      this.#resumeAgain = true
      return
    }
    this.#resuming = true
    room
      .resume()
      .then((plays) => {
        if (this.#room === room) this.#audioBlocked = !plays
      })
      .catch((err: unknown) => {
        console.error('[calls] resuming the call after the page came back failed', err)
        if (this.#room === room) this.#audioBlocked = true
      })
      .finally(() => {
        this.#resuming = false
        if (this.#resumeAgain) {
          this.#resumeAgain = false
          this.#resumeMedia()
        }
      })
  }
  readonly #onDeviceChange = () => void this.refreshDevices()

  #dispatch(e: CallEvent) {
    this.#s = callReducer(this.#s, e)
    this.#notify()
  }

  #notify() {
    for (const fn of [...this.#listeners]) fn()
  }

  #refresh() {
    this.#participants = this.#room ? withOwnName(this.#room.participants(), this.#call) : []
    this.#speaker = nextSpeaker(this.#speaker, this.#participants)
  }

  readonly #onSignal = (sig: RoomSignal) => {
    switch (sig.type) {
      case 'participants':
        return this.#refresh()
      case 'reconnecting':
      case 'reconnected':
        return this.#dispatch({ type: sig.type })
      case 'media':
        this.#dispatch({ type: 'media', device: sig.device, on: sig.on })
        if (sig.device === 'microphone') this.#syncMutedListen()
        return
      case 'audio':
        this.#audioBlocked = sig.blocked
        return
      case 'resumable':
        return this.#resumeMedia()
      case 'disconnected': {
        this.#dispatch({ type: 'disconnected', reason: sig.reason })
        this.#participants = []
        this.#speaker = null
        this.#audioBlocked = false
        this.#stopListening()
        this.#stopMutedListening()
        const call = this.#call
        if (sig.reason === 'call_over' && call) {
          this.#deps.client
            .get(call.id)
            .then((c) => {
              if (this.#call?.id === c.id) this.#finalState = c.state
            })
            .catch((err: unknown) => console.error('[calls] loading the ended call failed', err))
        }
      }
    }
  }

  /** Listen to my microphone while it is muted in a connected call; stop otherwise. */
  #syncMutedListen() {
    const room = this.#room
    const want = !!room && this.#s.phase === 'connected' && !this.#s.mic
    if (!want) return this.#stopMutedListening()
    if (this.#stopMutedListen || !room) return
    const turn = ++this.#mutedListenTurn
    this.#stopMutedListen = () => {} // starting: never twice
    room
      .listenWhileMuted((level) => this.#onMutedLevel(level))
      .then((stop) => {
        if (turn === this.#mutedListenTurn) this.#stopMutedListen = stop
        else stop()
      })
      .catch((err: unknown) => {
        if (turn === this.#mutedListenTurn) this.#stopMutedListen = null
        console.error('[calls] listening to the muted microphone failed', err)
      })
  }

  #stopMutedListening() {
    this.#mutedListenTurn++
    this.#stopMutedListen?.()
    this.#stopMutedListen = null
    this.#loudSince = null
    this.#quietSince = null
    this.#mutedButSpeaking = false
  }

  #onMutedLevel(level: number) {
    const now = Date.now()
    if (level >= MUTED_SPEECH_LEVEL) {
      this.#quietSince = null
      this.#loudSince ??= now
      if (now - this.#loudSince >= MUTED_SPEECH_MS) this.#mutedButSpeaking = true
    } else {
      this.#loudSince = null
      this.#quietSince ??= now
      if (now - this.#quietSince >= MUTED_SILENCE_MS) this.#mutedButSpeaking = false
    }
  }

  #listen(env: CallEnv) {
    if (this.#listening) return
    this.#listening = true
    env.win.addEventListener('pagehide', this.#onPageHide)
    env.doc.addEventListener('visibilitychange', this.#onVisibility)
    env.media?.addEventListener('devicechange', this.#onDeviceChange)
  }

  #stopListening() {
    if (!this.#listening || !this.#env) return
    this.#listening = false
    this.#env.win.removeEventListener('pagehide', this.#onPageHide)
    this.#env.doc.removeEventListener('visibilitychange', this.#onVisibility)
    this.#env.media?.removeEventListener('devicechange', this.#onDeviceChange)
    this.#env.mediaSession?.clear()
    this.#dropWakeLock()
  }

  /** In a call the system shows it as playing media (keeps the sound going in the background). */
  #showInSystem(env: CallEnv) {
    const call = this.#call
    if (call) env.mediaSession?.show(call.title)
    this.#holdWakeLock()
  }

  /** The screen stays on during the call; the browser drops the lock when hidden, so this runs again on visible. */
  #holdWakeLock() {
    const wakeLock = this.#env?.wakeLock
    if (!wakeLock || !this.#listening) return
    const previous = this.#releaseWakeLock
    this.#releaseWakeLock = null
    previous?.().catch((err: unknown) => console.error('[calls] releasing the wake lock failed', err))
    wakeLock
      .request()
      .then((release) => {
        if (this.#listening && !this.#releaseWakeLock) this.#releaseWakeLock = release
        else void release()
      })
      .catch((err: unknown) => console.error('[calls] the screen wake lock was refused', err))
  }

  #dropWakeLock() {
    const release = this.#releaseWakeLock
    this.#releaseWakeLock = null
    release?.().catch((err: unknown) => console.error('[calls] releasing the wake lock failed', err))
  }

  #detachRoom() {
    this.#unsubscribe()
    this.#unsubscribe = () => {}
    this.#room = null
  }

  #forget() {
    this.#stopMutedListening()
    this.#detachRoom()
    this.#attempt++
    this.#call = null
    this.#s = initialCallState
    this.#participants = []
    this.#speaker = null
    this.#audioBlocked = false
    this.#finalState = null
    this.#deviceProblem = null
    this.#hungUp = false
    this.#notify()
  }

  /** Switch to the remembered devices that are plugged in (before mic + camera turn on). */
  async #applyRemembered(room: CallRoom, env: CallEnv) {
    await this.refreshDevices()
    const remembered = readRemembered(env.storage)
    for (const kind of DEVICE_KINDS) {
      const id = remembered[kind]
      if (!id) continue
      if (!this.#devices[kind].some((d) => d.id === id)) {
        // Judged only when the browser lists real devices (none listed = no permission yet).
        // A chosen microphone no longer listed is a stale choice: cleared, and said so.
        if (kind === 'audioinput' && this.#devices.audioinput.length > 0) {
          try {
            forget(env.storage, 'audioinput')
          } catch (err) {
            console.error('[calls] clearing the stale microphone choice failed', err)
          }
          this.#deviceProblem = STALE_MICROPHONE_NOTE
        }
        continue
      }
      if (kind === 'audiooutput' && !env.canChooseSpeaker) continue
      try {
        await room.switchDevice(kind, id)
        this.#selected = { ...this.#selected, [kind]: id }
      } catch (err) {
        console.error(`[calls] the remembered ${kind} could not be used`, err)
      }
    }
  }

  async #join() {
    const call = this.#call
    if (!call) return
    const attempt = ++this.#attempt
    const stale = () => attempt !== this.#attempt
    const env = (this.#env ??= this.#deps.env())
    this.#canChooseSpeaker = env.canChooseSpeaker
    this.#canShareScreen = env.canShareScreen
    this.#listen(env)
    let room: CallRoom
    try {
      const mine = call.participants.find((p) => p.userId === this.#me)
      if (!mine || mine.response !== 'accepted') await this.#deps.client.accept(call.id)
      const t = await this.#deps.client.token(call.id)
      if (stale()) return
      this.#company = { noiseSuppression: t.noiseSuppression, moderator: t.moderator }
      try {
        room = await this.#deps.createRoom()
      } catch (err) {
        throw new Error(
          m.calls_view_load_failed({ error: err instanceof Error ? err.message : String(err) }),
          { cause: err },
        )
      }
      if (stale()) return
      this.#room = room
      this.#unsubscribe = room.on(this.#onSignal)
      try {
        await room.connect(t.url, t.token)
      } catch (err) {
        throw new Error(
          `could not connect to the call server (${err instanceof Error ? err.message : String(err)})`,
          { cause: err },
        )
      }
      if (stale()) {
        await room
          .disconnect()
          .catch((err: unknown) => console.error('[calls] leaving the room failed', err))
        return
      }
      this.#dispatch({ type: 'connected' })
      this.#showInSystem(env)
      this.#refresh()
      await this.#applyRemembered(room, env)
      if (stale()) return
      this.#media = readMedia(env.storage)
      await room.applyMedia(this.#media, { noiseSuppression: this.#company.noiseSuppression })
      if (stale()) return
      if (this.#startWith.microphone) await this.turn('microphone', true)
      if (stale()) return
      if (this.#startWith.camera) await this.turn('camera', true)
      if (stale()) return
      this.#syncMutedListen()
    } catch (err) {
      if (stale()) return
      this.#stopMutedListening()
      this.#detachRoom()
      this.#stopListening()
      this.#dispatch({ type: 'failed', problem: problemOf(err) })
    }
  }

  /** Leave the room and tell the server — once per call. */
  async #leave(keepalive: boolean): Promise<void> {
    const call = this.#call
    const room = this.#room
    const wasIn = this.inCall
    this.#attempt++
    this.#stopListening()
    this.#stopMutedListening()
    if (wasIn) this.#dispatch({ type: 'disconnected', reason: 'hung_up' })
    this.#detachRoom()
    this.#participants = []
    this.#speaker = null
    const disconnecting = room
      ? room
          .disconnect()
          .catch((err: unknown) => console.error('[calls] leaving the room failed', err))
      : Promise.resolve()
    if (!call || !wasIn || this.#hungUp) {
      await disconnecting
      return
    }
    this.#hungUp = true
    const told = this.#deps.client
      .hangup(call.id, { keepalive })
      .catch((err: unknown) => console.error('[calls] hang up failed', err))
    await Promise.all([disconnecting, told])
  }
}

/** The browser's side of the env (read when the first call starts). */
export function browserCallEnv(): CallEnv {
  const media = navigator.mediaDevices ?? null
  const session = 'mediaSession' in navigator ? navigator.mediaSession : null
  const wakeLock = 'wakeLock' in navigator ? navigator.wakeLock : null
  return {
    win: window,
    doc: document,
    mediaSession: session && {
      show(title) {
        session.metadata = new MediaMetadata({ title })
        session.playbackState = 'playing'
      },
      clear() {
        session.metadata = null
        session.playbackState = 'none'
      },
    },
    wakeLock: wakeLock && {
      async request() {
        const sentinel = await wakeLock.request('screen')
        return () => sentinel.release()
      },
    },
    media: media as MediaDevicesLike | null,
    storage: window.localStorage,
    canChooseSpeaker:
      typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
    canShareScreen: typeof media?.getDisplayMedia === 'function',
  }
}

/** The live call as the app runs it: livekit-client loaded on first use (it needs WebRTC). */
export function browserActiveCall(client: ActiveCallDeps['client']): ActiveCall {
  return new ActiveCall({
    client,
    createRoom: async () => (await import('./livekit-room')).createLiveKitRoom(),
    env: browserCallEnv,
  })
}
