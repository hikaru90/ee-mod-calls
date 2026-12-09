import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** livekit-client stand-in: a Room whose camera + microphone are on (no WebRTC, no server). */
const lk = vi.hoisted(() => {
  const camRestart = vi.fn(async (_opts?: object) => {})
  const micRestart = vi.fn(async (_opts?: object) => {})
  const rooms: Array<{ options: Record<string, unknown> }> = []
  class Room {
    options: Record<string, unknown>
    localParticipant = {
      getTrackPublication: (source: string) =>
        source === 'camera'
          ? { videoTrack: { restartTrack: camRestart } }
          : source === 'microphone'
            ? { audioTrack: { restartTrack: micRestart } }
            : undefined,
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
  return { camRestart, micRestart, rooms, Room }
})

vi.mock('livekit-client', () => ({
  Room: lk.Room,
  RoomEvent: new Proxy({}, { get: (_t, k) => String(k) }),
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
  lk.camRestart.mockClear()
  lk.micRestart.mockClear()
  lk.rooms.length = 0
})
afterEach(() => vi.unstubAllGlobals())

describe('livekit room: call quality', () => {
  it('Auto with the camera on restarts it without a resolution and drops the one set before', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'high', noiseCancellation: true })
    expect(lk.rooms[0].options.videoCaptureDefaults).toEqual({
      resolution: { width: 1920, height: 1080, frameRate: 30 },
    })

    await room.applyMedia({ videoQuality: 'auto', noiseCancellation: true })

    const defaults = lk.rooms[0].options.videoCaptureDefaults as Record<string, unknown>
    expect('resolution' in defaults).toBe(false)
    const restartedWith = lk.camRestart.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect('resolution' in restartedWith).toBe(false)
  })

  it('Low restarts the camera with its resolution', async () => {
    const room = createLiveKitRoom()
    await room.applyMedia({ videoQuality: 'low', noiseCancellation: false })
    expect(lk.camRestart).toHaveBeenLastCalledWith({
      resolution: { width: 640, height: 360, frameRate: 15 },
    })
  })
})
