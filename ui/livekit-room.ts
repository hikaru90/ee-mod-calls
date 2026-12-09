import {
  DisconnectReason,
  MediaDeviceFailure,
  Room,
  RoomEvent,
  Track,
  type Participant,
  type RemoteTrack,
} from 'livekit-client'
import type { CallParticipant, Device, EndReason, MediaFailure } from '$lib/calls/call-state'
import { audioCaptureOf, videoCaptureOf, type MediaSettings } from '$lib/calls/media-settings'
import { micLevelFromSamples } from '$lib/voice/voice-message'
import { GUEST_ATTRIBUTE, GUEST_ROLE } from '../../../modules/calls/guest-attribute'
import { MediaError, type CallRoom, type RoomSignal } from './room'

/**
 * CallRoom over `livekit-client` (Apache-2.0, pinned 2.23.0). Remote audio is
 * played through hidden <audio> elements this adapter owns; video goes to the
 * page as MediaStreams (one per track, reused so <video> never flickers).
 * Exercised against a real livekit-server in S4 (e2e); component tests use a
 * fake CallRoom.
 */

const SOURCE: Record<Device, Track.Source> = {
  microphone: Track.Source.Microphone,
  camera: Track.Source.Camera,
  screen: Track.Source.ScreenShare,
}

/** LiveKit's disconnect reason → what the page tells the person. */
export function endReasonOf(reason: DisconnectReason | undefined): EndReason {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return 'hung_up'
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'call_over'
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'joined_elsewhere'
    default:
      return 'connection_lost'
  }
}

/** The browser's getUserMedia / getDisplayMedia error → MediaFailure (LiveKit classifies it). */
export function mediaFailureOf(err: unknown): MediaFailure {
  switch (MediaDeviceFailure.getFailure(err)) {
    case MediaDeviceFailure.PermissionDenied:
      return 'permission_denied'
    case MediaDeviceFailure.NotFound:
      return 'not_found'
    case MediaDeviceFailure.DeviceInUse:
      return 'in_use'
    default:
      return 'other'
  }
}

export function createLiveKitRoom(): CallRoom {
  // Not on beforeunload: the call tab asks "leave this page?" there, and staying
  // must keep the call. Leaving for real is ActiveCall's pagehide (disconnect + hang-up).
  const room = new Room({ adaptiveStream: true, dynacast: true, disconnectOnPageLeave: false })
  const listeners = new Set<(s: RoomSignal) => void>()
  const emit = (s: RoomSignal) => {
    for (const fn of [...listeners]) fn(s)
  }
  const streams = new WeakMap<MediaStreamTrack, MediaStream>()
  const streamOf = (track: Track | undefined): MediaStream | null => {
    if (!track) return null
    const mst = track.mediaStreamTrack
    let s = streams.get(mst)
    if (!s) {
      s = new MediaStream([mst])
      streams.set(mst, s)
    }
    return s
  }
  const audio = document.createElement('div')
  audio.hidden = true
  audio.dataset.testid = 'call-remote-audio'

  const changed = () => emit({ type: 'participants' })
  room
    .on(RoomEvent.ParticipantConnected, changed)
    .on(RoomEvent.ParticipantDisconnected, changed)
    .on(RoomEvent.ParticipantNameChanged, changed)
    .on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) audio.append(track.attach())
      changed()
    })
    .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) for (const el of track.detach()) el.remove()
      changed()
    })
    .on(RoomEvent.TrackMuted, changed)
    .on(RoomEvent.TrackUnmuted, changed)
    .on(RoomEvent.LocalTrackPublished, changed)
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      if (pub.source === Track.Source.ScreenShare)
        emit({ type: 'media', device: 'screen', on: false })
      changed()
    })
    .on(RoomEvent.ActiveSpeakersChanged, changed)
    .on(RoomEvent.Reconnecting, () => emit({ type: 'reconnecting' }))
    .on(RoomEvent.Reconnected, () => emit({ type: 'reconnected' }))
    .on(RoomEvent.AudioPlaybackStatusChanged, () =>
      emit({ type: 'audio', blocked: !room.canPlaybackAudio }),
    )
    .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      audio.replaceChildren()
      audio.remove()
      emit({ type: 'disconnected', reason: endReasonOf(reason) })
    })

  const snapshot = (p: Participant, isLocal: boolean): CallParticipant => {
    const camera = p.getTrackPublication(Track.Source.Camera)
    const screen = p.getTrackPublication(Track.Source.ScreenShare)
    return {
      identity: p.identity,
      name: p.name || p.identity,
      isLocal,
      // Set in the guest's token by the server (modules/calls/livekit.ts mintGuestToken); people cannot change it.
      guest: p.attributes[GUEST_ATTRIBUTE] === GUEST_ROLE,
      micOn: p.isMicrophoneEnabled,
      cameraOn: p.isCameraEnabled && !!camera?.track && !camera.isMuted,
      speaking: p.isSpeaking,
      camera: streamOf(camera?.track),
      screen: screen && !screen.isMuted ? streamOf(screen.track) : null,
    }
  }

  return {
    async connect(url, token) {
      document.body.append(audio)
      await room.connect(url, token)
      if (!room.canPlaybackAudio) emit({ type: 'audio', blocked: true })
    },
    async disconnect() {
      await room.disconnect()
    },
    async setDevice(device, on) {
      const lp = room.localParticipant
      try {
        if (device === 'microphone') await lp.setMicrophoneEnabled(on)
        else if (device === 'camera') await lp.setCameraEnabled(on)
        else await lp.setScreenShareEnabled(on, { audio: false })
      } catch (err) {
        throw new MediaError(mediaFailureOf(err), err instanceof Error ? err.message : String(err))
      }
      // A cancelled screen picker resolves without a track.
      if (on && !lp.getTrackPublication(SOURCE[device])?.track) {
        throw new MediaError(
          device === 'screen' ? 'permission_denied' : 'other',
          `${device} did not start`,
        )
      }
    },
    async applyMedia(settings: MediaSettings) {
      const video = videoCaptureOf(settings.videoQuality)
      const audioOpts = audioCaptureOf(settings.noiseCancellation)
      // What the next camera / microphone starts with (the room reads these when a track is created) ...
      // Auto has no resolution: the key is left out, never set to undefined (livekit-client
      // reads Object.keys of whatever resolution it finds and throws on undefined).
      const videoDefaults = { ...room.options.videoCaptureDefaults }
      if (video.resolution) videoDefaults.resolution = video.resolution
      else delete videoDefaults.resolution
      room.options.videoCaptureDefaults = videoDefaults
      room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, ...audioOpts }
      // ... and the ones already on restart with them.
      const lp = room.localParticipant
      const cam = lp.getTrackPublication(Track.Source.Camera)?.videoTrack
      const mic = lp.getTrackPublication(Track.Source.Microphone)?.audioTrack
      if (cam) await cam.restartTrack(video.resolution ? { resolution: video.resolution } : {})
      if (mic) await mic.restartTrack(audioOpts)
    },
    async switchDevice(kind, deviceId) {
      if (!(await room.switchActiveDevice(kind, deviceId)))
        throw new Error(`the ${kind} did not switch to ${deviceId}`)
    },
    activeDevice(kind) {
      return room.getActiveDevice(kind) ?? null
    },
    microphoneTrack() {
      const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone)
      return pub?.track && !pub.isMuted ? pub.track.mediaStreamTrack : null
    },
    async listenWhileMuted(onLevel) {
      const deviceId = room.getActiveDevice('audioinput')
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      })
      const context = new AudioContext()
      try {
        const analyser = context.createAnalyser()
        analyser.fftSize = 1024
        analyser.smoothingTimeConstant = 0.8
        context.createMediaStreamSource(stream).connect(analyser)
        const samples = new Uint8Array(analyser.fftSize)
        const timer = setInterval(() => {
          analyser.getByteTimeDomainData(samples)
          onLevel(micLevelFromSamples(samples))
        }, 100)
        return () => {
          clearInterval(timer)
          for (const t of stream.getTracks()) t.stop()
          void context.close().catch((err: unknown) => console.error('[calls] closing the level meter failed', err))
        }
      } catch (err) {
        for (const t of stream.getTracks()) t.stop()
        await context.close()
        throw err
      }
    },
    async resume() {
      const mic = room.localParticipant.getTrackPublication(Track.Source.Microphone)
      if (mic?.audioTrack && !mic.isMuted && mic.audioTrack.mediaStreamTrack.readyState === 'ended')
        await mic.audioTrack.restartTrack()
      await room.startAudio()
      // A phone may pause the <audio> elements while another app is in front: play them again.
      for (const el of audio.querySelectorAll('audio')) if (el.paused) await el.play()
      return room.canPlaybackAudio
    },
    async startAudio() {
      await room.startAudio()
      emit({ type: 'audio', blocked: !room.canPlaybackAudio })
    },
    participants() {
      return [
        snapshot(room.localParticipant, true),
        ...[...room.remoteParticipants.values()].map((p) => snapshot(p, false)),
      ]
    },
    on(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
