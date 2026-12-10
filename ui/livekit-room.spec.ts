import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** livekit-client stand-in: a Room whose camera + microphone are on (no WebRTC, no server). */
const lk = vi.hoisted(() => {
  const micRestart = vi.fn(async (_opts?: object) => {})
  const camTrack = { id: 'cam' }
  const camera = { videoTrack: camTrack as object | undefined, track: camTrack as object | undefined, isMuted: false }
  const unpublishTrack = vi.fn(async (_track: object) => {
    camera.videoTrack = undefined
    camera.track = undefined
  })
  const setCameraEnabled = vi.fn(async (_on: boolean) => {
    camera.videoTrack = camTrack
    camera.track = camTrack
  })
  const rooms: Array<{ options: Record<string, unknown> }> = []
  class Room {
    options: Record<string, unknown>
    localParticipant = {
      getTrackPublication: (source: string) =>
        source === 'camera'
          ? camera.videoTrack
            ? camera
            : undefined
          : source === 'microphone'
            ? { audioTrack: { restartTrack: micRestart } }
            : undefined,
      unpublishTrack,
      setCameraEnabled,
    }
    remoteParticipants = new Map()
    constructor(options: Record<string, unknown>) {
      this.options = { ...options, videoCaptureDefaults: {}, audioCaptureDefaults: {} }
      rooms.push(this)
    }
    on() {
      return this
    }
  }
  return { micRestart, camTrack, camera, unpublishTrack, setCameraEnabled, rooms, Room }
})

vi.mock('livekit-client', () => ({
  Room: lk.Room,
  RoomEvent: new Proxy({}, { get: (_t, k) => String(k) }),
  ScreenSharePresets: {
    h1080fps30: { encoding: { maxBitrate: 5_000_000, maxFramerate: 30, priority: 'medium' } },
  },
  Track: {
    Source: { Microphone: 'microphone', Camera: 'camera', ScreenShare: 'screen_share' },
    Kind: { Audio: 'audio', Video: 'video' },
  },
  DisconnectReason: {},
  MediaDeviceFailure: { getFailure: () => undefined },
}))

const { createLiveKitRoom } = await import('./livekit-room')

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => ({ dataset: {}, hidden: false }) })
  lk.micRestart.mockClear()
  lk.unpublishTrack.mockClear()
  lk.setCameraEnabled.mockClear()
  lk.camera.videoTrack = lk.camTrack
  lk.camera.track = lk.camTrack
  lk.camera.isMuted = false
  lk.rooms.length = 0
})
afterEach(() => vi.unstubAllGlobals())

const options = () => lk.rooms[0].options as Record<string, Record<string, unknown>>

describe('livekit room: call quality', () => {
  it('publishes VP9 with a VP8 backup and screen share at 1080p30 / 5 Mbps', () => {
    createLiveKitRoom()
    expect(options()).toMatchObject({
      adaptiveStream: true,
      dynacast: true,
      disconnectOnPageLeave: false,
      publishDefaults: {
        videoCodec: 'vp9',
        backupCodec: true,
        screenShareEncoding: { maxBitrate: 5_000_000, maxFramerate: 30 },
      },
    })
  })

  it('Auto captures 1080p30 and publishes at 3 Mbps', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })
    expect(options().videoCaptureDefaults).toEqual({
      resolution: { width: 1920, height: 1080, frameRate: 30 },
    })
    expect(options().publishDefaults.videoEncoding).toEqual({ maxBitrate: 3_000_000, maxFramerate: 30 })
  })

  it('High publishes at 5 Mbps; Low drops the encoding key instead of setting it undefined', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'high', noiseCancellation: true })
    expect(options().publishDefaults.videoEncoding).toEqual({ maxBitrate: 5_000_000, maxFramerate: 30 })

    await room.applyMedia({ videoQuality: 'low', noiseCancellation: false })
    expect(options().videoCaptureDefaults).toEqual({
      resolution: { width: 640, height: 360, frameRate: 15 },
    })
    expect('videoEncoding' in options().publishDefaults).toBe(false)
    expect(options().publishDefaults.videoCodec).toBe('vp9')
  })

  it('a new quality republishes the camera that is on', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })
    expect(lk.unpublishTrack).not.toHaveBeenCalled()

    await room.applyMedia({ videoQuality: 'high', noiseCancellation: true })
    expect(lk.unpublishTrack).toHaveBeenCalledWith(lk.camTrack)
    expect(lk.setCameraEnabled).toHaveBeenCalledWith(true)
  })

  it('the same quality (only noise cancellation changed) leaves the camera alone and restarts the mic', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: false })
    expect(lk.unpublishTrack).not.toHaveBeenCalled()
    expect(lk.micRestart).toHaveBeenLastCalledWith({
      noiseSuppression: false,
      echoCancellation: false,
      autoGainControl: false,
    })
  })

  it('a muted camera is only unpublished on a new quality, not turned on', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })
    lk.camera.isMuted = true
    await room.applyMedia({ videoQuality: 'low', noiseCancellation: true })
    expect(lk.unpublishTrack).toHaveBeenCalledWith(lk.camTrack)
    expect(lk.setCameraEnabled).not.toHaveBeenCalled()
  })

  it('a failed republish surfaces as a MediaError', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })
    lk.setCameraEnabled.mockRejectedValueOnce(new Error('camera gone'))
    await expect(room.applyMedia({ videoQuality: 'high', noiseCancellation: true })).rejects.toMatchObject({
      name: 'MediaError',
      message: expect.stringContaining('camera gone'),
    })
  })
})
