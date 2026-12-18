import {
  AudioPresets,
  DisconnectReason,
  MediaDeviceFailure,
  Room,
  RoomEvent,
  ScreenSharePresets,
  Track,
  type Participant,
  type RemoteTrack,
} from 'livekit-client'
import type { CallParticipant, Device, EndReason, MediaFailure } from './call-state'
import {
  audioCaptureOf,
  videoCaptureOf,
  videoEncodingOf,
  type MediaSettings,
  type VideoQuality,
} from './media-settings'
import { micLevelFromSamples } from 'eigen-sdk/official/ui'
import { GUEST_ATTRIBUTE, GUEST_ROLE } from '../guest-attribute'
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
  // VP9 is crisper per bit; backupCodec also publishes VP8 for subscribers that cannot decode VP9.
  // Screen share always gets 1080p30 at 5 Mbps; the camera's encoding follows the quality (applyMedia).
  // Voice (wish eb7dafe6): Opus at up to 48 kbps with RED (redundant frames survive packet loss);
  // no DTX — its comfort noise is the hiss and pumping people heard between words. The microphone
  // starts with echo cancellation, noise suppression and auto gain on, mono (applyMedia keeps echo
  // cancellation and auto gain on whatever is chosen).
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    disconnectOnPageLeave: false,
    audioCaptureDefaults: { ...audioCaptureOf(true, true) },
    publishDefaults: {
      videoCodec: 'vp9',
      backupCodec: true,
      screenShareEncoding: ScreenSharePresets.h1080fps30.encoding,
      audioPreset: AudioPresets.music,
      dtx: false,
      red: true,
    },
  })
  // The microphone constraints in use (applyMedia): the muted-level meter opens the device with the same ones.
  let audioOpts = audioCaptureOf(true, true)
  // The quality the published camera was encoded with (encoding is fixed at publish time).
  let appliedQuality: VideoQuality | null = null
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
  // Wish d934eec7: a phone call (or another app taking the audio session) pauses the call's sound
  // and video, often without the page ever being hidden (a ringing banner). Whenever the system may
  // have given the media back, the call view resumes (resume() below): the page regains focus or
  // is shown again, the audio session is no longer interrupted, or a call <audio> was paused by
  // the system (it is played again; refused while the interruption lasts, retried on the next one).
  const resumable = () => emit({ type: 'resumable' })
  audio.addEventListener('pause', resumable, true)
  const audioSession = (navigator as Navigator & { audioSession?: EventTarget & { state?: string } }).audioSession
  const onAudioSession = () => {
    if (audioSession?.state !== 'interrupted') resumable()
  }
  const watchSystem = (on: boolean) => {
    if (on) {
      window.addEventListener('focus', resumable)
      window.addEventListener('pageshow', resumable)
      audioSession?.addEventListener('statechange', onAudioSession)
    } else {
      window.removeEventListener('focus', resumable)
      window.removeEventListener('pageshow', resumable)
      audioSession?.removeEventListener('statechange', onAudioSession)
    }
  }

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
    .on(RoomEvent.TrackMuted, (pub, participant) => {
      // Muted by the server (an admin, or calls.mute): the controls show it (only I can unmute).
      if (participant === room.localParticipant && pub.source === Track.Source.Microphone)
        emit({ type: 'media', device: 'microphone', on: false })
      changed()
    })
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
      watchSystem(false)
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
      watchSystem(true)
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
    async applyMedia(settings: MediaSettings, company: { noiseSuppression: boolean }) {
      const video = videoCaptureOf(settings.videoQuality)
      const encoding = videoEncodingOf(settings.videoQuality)
      audioOpts = audioCaptureOf(settings.noiseCancellation, company.noiseSuppression)
      // What the next camera / microphone starts and publishes with (read when a track is created
      // and published). A key with no value is left out, never set to undefined (livekit-client
      // reads Object.keys of what it finds and throws on undefined).
      room.options.videoCaptureDefaults = {
        ...room.options.videoCaptureDefaults,
        resolution: video.resolution,
      }
      const publishDefaults = { ...room.options.publishDefaults }
      if (encoding) publishDefaults.videoEncoding = encoding
      else delete publishDefaults.videoEncoding
      room.options.publishDefaults = publishDefaults
      room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, ...audioOpts }
      const qualityChanged = appliedQuality !== null && appliedQuality !== settings.videoQuality
      // ... and the ones already on take them: the camera's encoding is fixed at publish time, so a
      // new quality republishes it (a muted camera is only unpublished: the next turn-on publishes fresh).
      const lp = room.localParticipant
      const camPub = lp.getTrackPublication(Track.Source.Camera)
      const mic = lp.getTrackPublication(Track.Source.Microphone)?.audioTrack
      if (camPub?.videoTrack && qualityChanged) {
        const wasOn = !camPub.isMuted
        try {
          await lp.unpublishTrack(camPub.videoTrack)
          if (wasOn) await lp.setCameraEnabled(true)
        } catch (err) {
          throw new MediaError(mediaFailureOf(err), err instanceof Error ? err.message : String(err))
        }
        if (wasOn && !lp.getTrackPublication(Track.Source.Camera)?.track)
          throw new MediaError('other', 'camera did not restart at the new quality')
      }
      // The device in use goes along: LiveKit's restart drops every constraint when it has no deviceId
      // (the noise switch then did nothing and the microphone fell back to the system default).
      const deviceId = room.getActiveDevice('audioinput')
      if (mic) await mic.restartTrack(deviceId ? { ...audioOpts, deviceId } : audioOpts)
      // Only after the camera took it: a failed republish is retried on the next apply.
      appliedQuality = settings.videoQuality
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
      // The same processing as the published microphone: a second capture of one device with other
      // settings can switch the shared device's processing (echo cancellation) for both.
      const processing = {
        echoCancellation: audioOpts.echoCancellation,
        noiseSuppression: audioOpts.noiseSuppression,
        autoGainControl: audioOpts.autoGainControl,
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { ...processing, deviceId: { exact: deviceId } } : processing,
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
      const lp = room.localParticipant
      const mic = lp.getTrackPublication(Track.Source.Microphone)
      if (mic?.audioTrack && !mic.isMuted && mic.audioTrack.mediaStreamTrack.readyState === 'ended')
        await mic.audioTrack.restartTrack()
      // The system ends the camera too during a phone call (the self view and what others see go black).
      const cam = lp.getTrackPublication(Track.Source.Camera)
      if (cam?.videoTrack && !cam.isMuted && cam.videoTrack.mediaStreamTrack.readyState === 'ended')
        await cam.videoTrack.restartTrack()
      await room.startAudio()
      // A phone may pause the <audio> elements while another app is in front: play them again.
      for (const el of audio.querySelectorAll('audio')) if (el.paused) await el.play()
      // ... and the call's <video> tiles (muted, so playing them needs no tap): paused, they stay black.
      for (const el of document.querySelectorAll<HTMLVideoElement>('video[data-testid="call-video"]'))
        if (el.paused && el.srcObject) await el.play()
      changed()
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
