import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MEDIA,
  MEDIA_KEY,
  audioCaptureOf,
  readMedia,
  saveMedia,
  videoCaptureOf,
  videoEncodingOf,
  VIDEO_QUALITY_LABEL,
} from './media-settings'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial }
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
  }
}

describe('media settings (a client media preference, remembered per browser)', () => {
  it('defaults to auto video with noise cancellation on', () => {
    expect(readMedia(memoryStorage())).toEqual(DEFAULT_MEDIA)
    expect(DEFAULT_MEDIA).toEqual({ videoQuality: 'auto', noiseCancellation: true })
  })

  it('remembers a change and keeps the other setting', () => {
    const s = memoryStorage()
    saveMedia(s, { videoQuality: 'low' })
    saveMedia(s, { noiseCancellation: false })
    expect(readMedia(s)).toEqual({ videoQuality: 'low', noiseCancellation: false })
    expect(s.data[MEDIA_KEY]).toBeDefined()
  })

  it('reports and ignores a broken stored value', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(readMedia(memoryStorage({ [MEDIA_KEY]: '{"videoQuality":"ultra"}' }))).toEqual(
      DEFAULT_MEDIA,
    )
    expect(readMedia(memoryStorage({ [MEDIA_KEY]: 'nope' }))).toEqual(DEFAULT_MEDIA)
    expect(err).toHaveBeenCalledTimes(2)
    err.mockRestore()
  })

  it('maps video quality to camera capture: auto and high are 1080p30, low is 360p15', () => {
    expect(videoCaptureOf('auto')).toEqual({ resolution: { width: 1920, height: 1080, frameRate: 30 } })
    expect(videoCaptureOf('high')).toEqual({ resolution: { width: 1920, height: 1080, frameRate: 30 } })
    expect(videoCaptureOf('low')).toEqual({ resolution: { width: 640, height: 360, frameRate: 15 } })
  })

  it('maps video quality to the publish encoding: auto 3 Mbps, high 5 Mbps, low left to LiveKit', () => {
    expect(videoEncodingOf('auto')).toEqual({ maxBitrate: 3_000_000, maxFramerate: 30 })
    expect(videoEncodingOf('high')).toEqual({ maxBitrate: 5_000_000, maxFramerate: 30 })
    expect(videoEncodingOf('low')).toBeNull()
  })

  it('labels auto and high as 1080p', () => {
    expect(VIDEO_QUALITY_LABEL.auto).toBe('Auto (1080p)')
    expect(VIDEO_QUALITY_LABEL.high).toBe('High (1080p, more bandwidth)')
  })

  it('maps noise cancellation to the three browser audio constraints', () => {
    // Echo cancellation and auto gain never switch off (wishes 7e06c2f4, 356ff420: no echo).
    expect(audioCaptureOf(true, true)).toEqual({
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
      channelCount: 1,
    })
    expect(audioCaptureOf(false, true)).toEqual({
      noiseSuppression: false,
      echoCancellation: true,
      autoGainControl: true,
      channelCount: 1,
    })
    // The company switched it off (wish 94e80c70): off whatever I chose.
    expect(audioCaptureOf(true, false)).toMatchObject({ noiseSuppression: false, echoCancellation: true })
  })
})
