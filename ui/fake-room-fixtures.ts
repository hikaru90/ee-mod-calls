import type { CallEnv, MediaDevicesLike } from './active-call.svelte'
import type { CallParticipant, Device, MediaFailure } from './call-state'
import type { CallDto, CallTokenDto } from '../published/client'
import type { DeviceInfo, DeviceKind, DeviceStorage } from '../published/devices'
import type { MediaSettings } from './media-settings'
import { MediaError, type CallRoom, type RoomSignal } from './room'

/**
 * Test doubles for the live call (unit + component specs only): a room with
 * no server, devices the spec lists, storage in memory. The spec decides who
 * is in the room and what the devices do.
 */

const stream = () => (typeof MediaStream === 'undefined' ? null : new MediaStream())

export class FakeRoom implements CallRoom {
  connectedWith: [string, string] | null = null
  disconnects = 0
  devices: Record<Device, boolean> = { microphone: false, camera: false, screen: false }
  failures: Partial<Record<Device, MediaFailure>> = {}
  remote: CallParticipant[] = []
  active: Partial<Record<DeviceKind, string>> = {}
  switches: Array<[DeviceKind, string]> = []
  switchFailure: Partial<Record<DeviceKind, string>> = {}
  /** The media settings the call applied, in order. */
  applied: MediaSettings[] = []
  /** Resolves connect() when the spec says so (null: at once). */
  holdConnect: Promise<void> | null = null
  private readonly listeners = new Set<(s: RoomSignal) => void>()
  readonly cameraStream = stream()
  readonly screenStream = stream()

  async connect(url: string, token: string) {
    if (this.holdConnect) await this.holdConnect
    this.connectedWith = [url, token]
  }
  async disconnect() {
    this.disconnects++
    this.emit({ type: 'disconnected', reason: 'hung_up' })
  }
  async setDevice(device: Device, on: boolean) {
    const failure = this.failures[device]
    if (on && failure) throw new MediaError(failure, `${device} failed`)
    this.devices[device] = on
    this.emit({ type: 'participants' })
  }
  async switchDevice(kind: DeviceKind, deviceId: string) {
    const failure = this.switchFailure[kind]
    if (failure) throw new Error(failure)
    this.switches.push([kind, deviceId])
    this.active[kind] = deviceId
  }
  async applyMedia(settings: MediaSettings) {
    this.applied.push(settings)
  }
  activeDevice(kind: DeviceKind) {
    return this.active[kind] ?? null
  }
  async startAudio() {}
  resumes = 0
  /** What resume() reports (false: sound stays blocked); a string makes it throw. */
  resumeResult: boolean | string = true
  async resume() {
    this.resumes++
    if (typeof this.resumeResult === 'string') throw new Error(this.resumeResult)
    return this.resumeResult
  }
  /** The page listening to my muted microphone (null: not listening). */
  mutedListener: ((level: number) => void) | null = null
  mutedListens = 0
  async listenWhileMuted(onLevel: (level: number) => void) {
    this.mutedListens++
    this.mutedListener = onLevel
    return () => {
      if (this.mutedListener === onLevel) this.mutedListener = null
    }
  }
  /** My muted microphone hears this loudness (0–1). */
  level(level: number) {
    this.mutedListener?.(level)
  }
  /** My microphone while it is on: a stand-in track (specs never record real audio). */
  readonly micTrack = {
    kind: 'audio',
    id: 'fake-mic',
    enabled: true,
  } as unknown as MediaStreamTrack
  microphoneTrack(): MediaStreamTrack | null {
    return this.connectedWith && this.devices.microphone ? this.micTrack : null
  }
  participants(): CallParticipant[] {
    const me: CallParticipant = {
      identity: 'ann',
      name: 'Ann Example',
      isLocal: true,
      guest: false,
      micOn: this.devices.microphone,
      cameraOn: this.devices.camera,
      speaking: false,
      camera: this.devices.camera ? this.cameraStream : null,
      screen: this.devices.screen ? this.screenStream : null,
    }
    return this.connectedWith ? [me, ...this.remote] : []
  }
  on(fn: (s: RoomSignal) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  emit(s: RoomSignal) {
    for (const fn of [...this.listeners]) fn(s)
  }
  get listening() {
    return this.listeners.size
  }
}

export class FakeMedia implements MediaDevicesLike {
  list: DeviceInfo[]
  private readonly fns = new Set<() => void>()
  constructor(list: DeviceInfo[] = defaultDevices()) {
    this.list = list
  }
  async enumerateDevices() {
    return this.list
  }
  addEventListener(_type: 'devicechange', fn: () => void) {
    this.fns.add(fn)
  }
  removeEventListener(_type: 'devicechange', fn: () => void) {
    this.fns.delete(fn)
  }
  change(list: DeviceInfo[]) {
    this.list = list
    for (const fn of [...this.fns]) fn()
  }
  get listening() {
    return this.fns.size
  }
}

export const defaultDevices = (): DeviceInfo[] => [
  { kind: 'audioinput', deviceId: 'default', label: 'Default microphone' },
  { kind: 'audioinput', deviceId: 'mic-usb', label: 'USB Headset' },
  { kind: 'audiooutput', deviceId: 'default', label: 'Default speakers' },
  { kind: 'audiooutput', deviceId: 'spk-usb', label: 'USB Headset speakers' },
  { kind: 'videoinput', deviceId: 'cam-1', label: 'Built-in camera' },
  { kind: 'videoinput', deviceId: 'cam-2', label: 'Desk camera' },
]

export class FakeWindow {
  private readonly fns = new Set<(e: { persisted: boolean }) => void>()
  addEventListener(_type: 'pagehide', fn: (e: { persisted: boolean }) => void) {
    this.fns.add(fn)
  }
  removeEventListener(_type: 'pagehide', fn: (e: { persisted: boolean }) => void) {
    this.fns.delete(fn)
  }
  /** persisted: the page goes to the back/forward cache (a phone switching apps), not away. */
  pagehide(persisted = false) {
    for (const fn of [...this.fns]) fn({ persisted })
  }
  get listening() {
    return this.fns.size
  }
}

export class FakeDocument {
  visibilityState: 'visible' | 'hidden' = 'visible'
  private readonly fns = new Set<() => void>()
  addEventListener(_type: 'visibilitychange', fn: () => void) {
    this.fns.add(fn)
  }
  removeEventListener(_type: 'visibilitychange', fn: () => void) {
    this.fns.delete(fn)
  }
  show(state: 'visible' | 'hidden') {
    this.visibilityState = state
    for (const fn of [...this.fns]) fn()
  }
  get listening() {
    return this.fns.size
  }
}

export class FakeMediaSession {
  title: string | null = null
  playing = false
  show(title: string) {
    this.title = title
    this.playing = true
  }
  clear() {
    this.title = null
    this.playing = false
  }
}

export class FakeWakeLock {
  requests = 0
  held = 0
  async request() {
    this.requests++
    this.held++
    let released = false
    return async () => {
      if (released) return
      released = true
      this.held--
    }
  }
}

export function memoryStorage(
  initial: Record<string, string> = {},
): DeviceStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) }
}

export function fakeEnv(
  over: Partial<CallEnv> = {},
): CallEnv & {
  win: FakeWindow
  doc: FakeDocument
  media: FakeMedia
  mediaSession: FakeMediaSession
  wakeLock: FakeWakeLock
} {
  return {
    win: new FakeWindow(),
    doc: new FakeDocument(),
    mediaSession: new FakeMediaSession(),
    wakeLock: new FakeWakeLock(),
    media: new FakeMedia(),
    storage: memoryStorage(),
    canChooseSpeaker: true,
    canShareScreen: true,
    ...over,
  } as CallEnv & {
    win: FakeWindow
    doc: FakeDocument
    media: FakeMedia
    mediaSession: FakeMediaSession
    wakeLock: FakeWakeLock
  }
}

export const fakeCall = (
  over: Partial<CallDto> = {},
  response: 'accepted' | 'none' = 'accepted',
): CallDto => ({
  id: 'call-1',
  contextKind: 'dm',
  contextId: 'dm-1',
  title: 'Ann Example, Ben Example',
  startedBy: 'ben',
  startedByName: 'Ben Example',
  state: 'ringing',
  startedAt: '2026-11-11T09:00:00.000Z',
  answeredAt: null,
  endedAt: null,
  ringUntil: '2026-11-11T09:00:45.000Z',
  participants: [
    {
      userId: 'ben',
      name: 'Ben Example',
      guest: false,
      response: 'accepted',
      joinedAt: null,
      leftAt: null,
      inRoom: false,
      transcribing: true,
    },
    {
      userId: 'ann',
      name: 'Ann Example',
      guest: false,
      response,
      joinedAt: null,
      leftAt: null,
      inRoom: false,
      transcribing: true,
    },
  ],
  scheduledStart: null,
  scheduledEnd: null,
  closesAt: null,
  externalUrl: null,
  transcriptionOff: null,
  guests: [],
  brain: { listening: false, by: null, byName: null, since: null, turnedOnBy: [], shared: [] },
  agenda: [],
  ...over,
})

export const fakeToken: CallTokenDto = {
  url: 'wss://rtc.example.test',
  room: 'ee-call-call-1',
  identity: 'ann',
  token: 'tok',
  expiresAt: '2026-11-11T09:10:00.000Z',
  noiseSuppression: true,
  moderator: false,
}

export const remotePerson = (over: Partial<CallParticipant> = {}): CallParticipant => ({
  identity: 'ben',
  name: 'Ben Example',
  isLocal: false,
  guest: false,
  micOn: false,
  cameraOn: true,
  speaking: false,
  camera: stream(),
  screen: null,
  ...over,
})
