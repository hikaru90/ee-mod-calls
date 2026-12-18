import { describe, expect, it, vi } from 'vitest'
import { CallRequestError } from '../published/client'
import { DEVICES_KEY } from '../published/devices'
import { ActiveCall, type CallEnv } from './active-call.svelte'
import { FakeRoom, fakeCall, fakeEnv, fakeToken, memoryStorage, remotePerson } from './fake-room-fixtures'

function setup(
  opts: { room?: FakeRoom; env?: Partial<CallEnv>; token?: () => Promise<typeof fakeToken> } = {},
) {
  const room = opts.room ?? new FakeRoom()
  const env = fakeEnv(opts.env)
  const client = {
    accept: vi.fn(async () => fakeCall()),
    token: vi.fn(opts.token ?? (async () => fakeToken)),
    hangup: vi.fn(async () => fakeCall({ state: 'ended' })),
    get: vi.fn(async () => fakeCall({ state: 'missed' })),
  }
  const createRoom = vi.fn(async () => room)
  const active = new ActiveCall({ client, createRoom, env: () => env })
  return { active, room, env, client, createRoom }
}

const connected = (active: ActiveCall) =>
  vi.waitFor(() => expect(active.state.phase).toBe('connected'))
const settled = (active: ActiveCall) => vi.waitFor(() => expect(active.state.camera).toBe(true))

describe('ActiveCall: one live call above the pages', () => {
  it('open joins: accepts when I have not, takes a token, connects, turns mic + camera on', async () => {
    const { active, room, client } = setup()
    expect(active.open(fakeCall({}, 'none'), 'ann')).toBe('joining')
    expect(active.inCall).toBe(true)
    await settled(active)
    expect(client.accept).toHaveBeenCalledWith('call-1')
    expect(client.token).toHaveBeenCalledWith('call-1')
    expect(room.connectedWith).toEqual(['wss://rtc.example.test', 'tok'])
    expect(active.state.mic).toBe(true)
    expect(active.call?.id).toBe('call-1')
    expect(active.participants.map((p) => p.identity)).toEqual(['ann'])
  })

  it('opening the same call again only shows it (no second join)', async () => {
    const { active, client, createRoom } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.open(fakeCall(), 'ann')).toBe('here')
    expect(client.token).toHaveBeenCalledOnce()
    expect(createRoom).toHaveBeenCalledOnce()
  })

  it('opening another call while in one is refused: I am already in a call', async () => {
    const { active, client } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.open(fakeCall({ id: 'call-2', title: 'Standup' }), 'ann')).toBe('busy')
    expect(active.call?.id).toBe('call-1')
    expect(active.state.phase).toBe('connected')
    expect(client.token).toHaveBeenCalledOnce()
  })

  it('hang up: leaves the room, tells the server once, stops listening; release forgets the call', async () => {
    const { active, room, client, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(env.win.listening).toBe(1)
    expect(env.media.listening).toBe(1)
    await active.hangUp()
    expect(room.disconnects).toBe(1)
    expect(client.hangup).toHaveBeenCalledExactlyOnceWith('call-1', { keepalive: false })
    expect(active.state.phase).toBe('ended')
    expect(active.state.ended).toBe('hung_up')
    expect(active.inCall).toBe(false)
    expect(env.win.listening).toBe(0)
    expect(env.media.listening).toBe(0)
    await active.hangUp()
    expect(client.hangup).toHaveBeenCalledOnce()
    active.release()
    expect(active.call).toBeNull()
  })

  it('release while still in the call keeps it (only a call that is over is forgotten)', async () => {
    const { active } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    active.release()
    expect(active.call?.id).toBe('call-1')
    expect(active.inCall).toBe(true)
  })

  it('closing or leaving the tab (pagehide) hangs up with keepalive', async () => {
    const { active, room, client, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    env.win.pagehide()
    await vi.waitFor(() =>
      expect(client.hangup).toHaveBeenCalledExactlyOnceWith('call-1', { keepalive: true }),
    )
    expect(room.disconnects).toBe(1)
  })

  it('close (the nucleus layout goes away) hangs up with keepalive', async () => {
    const { active, client } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    active.close()
    await vi.waitFor(() =>
      expect(client.hangup).toHaveBeenCalledExactlyOnceWith('call-1', { keepalive: true }),
    )
  })

  it('hanging up while still connecting never ends up in the room', async () => {
    let let_go = () => {}
    const room = new FakeRoom()
    room.holdConnect = new Promise<void>((r) => (let_go = r))
    const { active, client } = setup({ room })
    active.open(fakeCall(), 'ann')
    // The room exists and connect() is in flight.
    await vi.waitFor(() => expect(room.listening).toBe(1))
    await active.hangUp()
    let_go()
    await vi.waitFor(() => expect(room.disconnects).toBeGreaterThanOrEqual(1))
    expect(active.state.phase).toBe('ended')
    expect(room.devices.microphone).toBe(false)
    expect(client.hangup).toHaveBeenCalledOnce()
  })

  it('the call closing on the server: ended (call_over) with how it ended', async () => {
    const { active, room, client } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    room.emit({ type: 'disconnected', reason: 'call_over' })
    expect(active.state.ended).toBe('call_over')
    expect(active.inCall).toBe(false)
    await vi.waitFor(() => expect(active.finalState).toBe('missed'))
    expect(client.get).toHaveBeenCalledWith('call-1')
    expect(client.hangup).not.toHaveBeenCalled()
  })

  it('a lost connection can be rejoined', async () => {
    const { active, room, client } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    room.emit({ type: 'disconnected', reason: 'connection_lost' })
    active.rejoin()
    await connected(active)
    expect(client.token).toHaveBeenCalledTimes(2)
  })

  it('after a call is over, opening another one joins it', async () => {
    const rooms = [new FakeRoom(), new FakeRoom()]
    const { active, client, createRoom } = setup()
    createRoom.mockImplementation(async () => rooms.shift()!)
    active.open(fakeCall(), 'ann')
    await settled(active)
    await active.hangUp()
    expect(active.open(fakeCall({ id: 'call-2' }), 'ann')).toBe('joining')
    await settled(active)
    expect(active.call?.id).toBe('call-2')
    expect(client.token).toHaveBeenLastCalledWith('call-2')
  })

  it('calls not set up: the problem, no room', async () => {
    const { active, createRoom } = setup({
      token: async () => {
        throw new CallRequestError({
          kind: 'not_configured',
          message: 'Calls are not set up on this server',
          agent: null,
        })
      },
    })
    active.open(fakeCall(), 'ann')
    await vi.waitFor(() => expect(active.state.phase).toBe('error'))
    expect(active.state.problem?.kind).toBe('not_configured')
    expect(createRoom).not.toHaveBeenCalled()
  })

  it('the room failing to load is a problem the person reads (no silent failure)', async () => {
    const { active, createRoom } = setup()
    createRoom.mockRejectedValueOnce(new Error('chunk failed'))
    active.open(fakeCall(), 'ann')
    await vi.waitFor(() => expect(active.state.phase).toBe('error'))
    expect(active.state.problem?.message).toMatch(/chunk failed/)
  })

  it('the active speaker: the remote person speaking, kept through a pause', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    room.remote = [remotePerson(), remotePerson({ identity: 'cy', name: 'Cy', speaking: true })]
    room.emit({ type: 'participants' })
    expect(active.speaker).toBe('cy')
    room.remote = [remotePerson(), remotePerson({ identity: 'cy', name: 'Cy' })]
    room.emit({ type: 'participants' })
    expect(active.speaker).toBe('cy')
  })
})

describe('ActiveCall: choosing devices', () => {
  it('lists microphones, speakers and cameras once in the call; refreshes when devices change', async () => {
    const { active, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.devices.audioinput.map((d) => d.id)).toEqual(['default', 'mic-usb'])
    expect(active.devices.audiooutput.map((d) => d.id)).toEqual(['default', 'spk-usb'])
    expect(active.devices.videoinput.map((d) => d.id)).toEqual(['cam-1', 'cam-2'])
    env.media.change([{ kind: 'audioinput', deviceId: 'mic-new', label: 'New mic' }])
    await vi.waitFor(() => expect(active.devices.audioinput.map((d) => d.id)).toEqual(['mic-new']))
    expect(active.devices.videoinput).toEqual([])
  })

  it('choosing a device switches the room to it and remembers it for this browser', async () => {
    const storage = memoryStorage()
    const { active, room } = setup({ env: { storage } })
    active.open(fakeCall(), 'ann')
    await settled(active)
    await active.chooseDevice('audioinput', 'mic-usb')
    await active.chooseDevice('videoinput', 'cam-2')
    await active.chooseDevice('audiooutput', 'spk-usb')
    expect(room.switches).toEqual([
      ['audioinput', 'mic-usb'],
      ['videoinput', 'cam-2'],
      ['audiooutput', 'spk-usb'],
    ])
    expect(active.selected).toEqual({
      audioinput: 'mic-usb',
      videoinput: 'cam-2',
      audiooutput: 'spk-usb',
    })
    expect(JSON.parse(storage.data[DEVICES_KEY])).toEqual({
      audioinput: 'mic-usb',
      videoinput: 'cam-2',
      audiooutput: 'spk-usb',
    })
  })

  it('the next call starts on the remembered devices (switched before mic and camera turn on)', async () => {
    const storage = memoryStorage({
      [DEVICES_KEY]: JSON.stringify({
        audioinput: 'mic-usb',
        videoinput: 'cam-2',
        audiooutput: 'spk-usb',
      }),
    })
    const room = new FakeRoom()
    const order: string[] = []
    const switchDevice = room.switchDevice.bind(room)
    room.switchDevice = async (k, id) => {
      order.push(`switch ${k}`)
      await switchDevice(k, id)
    }
    const setDevice = room.setDevice.bind(room)
    room.setDevice = async (d, on) => {
      order.push(`${d} ${on}`)
      await setDevice(d, on)
    }
    const { active } = setup({ room, env: { storage } })
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(order).toEqual([
      'switch audioinput',
      'switch audiooutput',
      'switch videoinput',
      'microphone true',
      'camera true',
    ])
    expect(active.selected).toEqual({
      audioinput: 'mic-usb',
      videoinput: 'cam-2',
      audiooutput: 'spk-usb',
    })
  })

  it('a remembered device that is not plugged in is not used', async () => {
    const storage = memoryStorage({ [DEVICES_KEY]: JSON.stringify({ audioinput: 'mic-gone' }) })
    const { active, room } = setup({ env: { storage } })
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(room.switches).toEqual([])
    expect(active.selected.audioinput).toBe('default')
  })

  it('a device that does not switch says so and keeps the previous one', async () => {
    const room = new FakeRoom()
    room.switchFailure.videoinput = 'Could not start video source'
    const { active } = setup({ room })
    active.open(fakeCall(), 'ann')
    await settled(active)
    await active.chooseDevice('videoinput', 'cam-2')
    expect(active.deviceProblem).toMatch(/Desk camera.*Could not start video source/)
    expect(active.selected.videoinput).toBe('cam-1')
    active.dismissDeviceProblem()
    expect(active.deviceProblem).toBeNull()
  })

  it('a browser that cannot choose the speaker: no switch is attempted, a remembered speaker is not applied', async () => {
    const storage = memoryStorage({ [DEVICES_KEY]: JSON.stringify({ audiooutput: 'spk-usb' }) })
    const { active, room } = setup({ env: { storage, canChooseSpeaker: false } })
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.canChooseSpeaker).toBe(false)
    await active.chooseDevice('audiooutput', 'spk-usb')
    expect(room.switches).toEqual([])
  })
})

describe('ActiveCall: the call as the server sees it now (clock, transcription switches)', () => {
  it('update takes a newer view of the same call and tells subscribers; another call is ignored', async () => {
    const { active } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    const heard = vi.fn()
    active.subscribe(heard)
    active.update(fakeCall({ state: 'active', answeredAt: '2026-11-11T09:00:05.000Z' }))
    expect(active.call?.answeredAt).toBe('2026-11-11T09:00:05.000Z')
    expect(heard).toHaveBeenCalledOnce()
    active.update(fakeCall({ id: 'call-2', answeredAt: null }))
    expect(active.call?.answeredAt).toBe('2026-11-11T09:00:05.000Z')
    expect(heard).toHaveBeenCalledOnce()
  })

  it('refresh asks the server for the call and takes it', async () => {
    const { active, client } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    client.get.mockResolvedValueOnce(
      fakeCall({ state: 'active', answeredAt: '2026-11-11T09:00:07.000Z' }),
    )
    await active.refresh()
    expect(client.get).toHaveBeenCalledWith('call-1')
    expect(active.call?.answeredAt).toBe('2026-11-11T09:00:07.000Z')
  })

  it('microphoneTrack: my microphone while it is on, null when off or not in a room', async () => {
    const { active } = setup()
    expect(active.microphoneTrack()).toBeNull()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.microphoneTrack()).not.toBeNull()
    await active.turn('microphone', false)
    expect(active.microphoneTrack()).toBeNull()
  })
})

describe('ActiveCall: "You\'re muted" when I speak into a muted microphone', () => {
  const at = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(ms)

  it('listens only while muted; speaking ~500 ms shows the hint, silence hides it, unmute stops listening', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(room.mutedListener).toBeNull()

    await active.turn('microphone', false)
    await vi.waitFor(() => expect(room.mutedListener).not.toBeNull())

    at(1_000)
    room.level(0.4)
    at(1_300)
    room.level(0.4)
    expect(active.mutedButSpeaking).toBe(false)
    at(1_600)
    room.level(0.4)
    expect(active.mutedButSpeaking).toBe(true)

    at(2_000)
    room.level(0.01)
    at(3_000)
    room.level(0.01)
    expect(active.mutedButSpeaking).toBe(true)
    at(4_600)
    room.level(0.01)
    expect(active.mutedButSpeaking).toBe(false)

    at(5_000)
    room.level(0.5)
    at(5_600)
    room.level(0.5)
    expect(active.mutedButSpeaking).toBe(true)
    await active.unmuteFromHint()
    expect(active.state.mic).toBe(true)
    expect(active.mutedButSpeaking).toBe(false)
    expect(room.mutedListener).toBeNull()
    vi.restoreAllMocks()
  })

  it('a call that starts muted listens from the start; hanging up stops it', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann', { microphone: false, camera: true })
    await settled(active)
    await vi.waitFor(() => expect(room.mutedListener).not.toBeNull())
    await active.hangUp()
    expect(room.mutedListener).toBeNull()
  })

  it('short noises (under 500 ms) never show the hint', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann', { microphone: false, camera: true })
    await settled(active)
    await vi.waitFor(() => expect(room.mutedListener).not.toBeNull())
    at(1_000)
    room.level(0.6)
    at(1_300)
    room.level(0.01)
    at(1_400)
    room.level(0.6)
    at(1_700)
    room.level(0.6)
    expect(active.mutedButSpeaking).toBe(false)
    vi.restoreAllMocks()
  })
})

describe('ActiveCall: switching apps on a phone keeps the call and its sound', () => {
  it('a pagehide into the back/forward cache (persisted) does not hang up; a real one does', async () => {
    const { active, room, client, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    env.win.pagehide(true)
    expect(room.disconnects).toBe(0)
    expect(client.hangup).not.toHaveBeenCalled()
    expect(active.inCall).toBe(true)
    env.win.pagehide(false)
    await vi.waitFor(() => expect(client.hangup).toHaveBeenCalledWith('call-1', { keepalive: true }))
    expect(room.disconnects).toBe(1)
  })

  it('back to visible: the room resumes its sound and the wake lock is taken again', async () => {
    const { active, room, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    await vi.waitFor(() => expect(env.wakeLock.held).toBe(1))
    env.doc.show('hidden')
    expect(room.resumes).toBe(0)
    env.doc.show('visible')
    expect(room.resumes).toBe(1)
    await vi.waitFor(() => expect(env.wakeLock.requests).toBe(2))
    await vi.waitFor(() => expect(env.wakeLock.held).toBe(1))
    expect(active.audioBlocked).toBe(false)
  })

  it('a phone call ended (the system gave the media back, page still visible): the room resumes — wish d934eec7', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(room.resumes).toBe(0)
    room.emit({ type: 'resumable' })
    await vi.waitFor(() => expect(room.resumes).toBe(1))
    expect(active.audioBlocked).toBe(false)
  })

  it('the join token carries the company noise setting and whether I moderate; my microphone gets it', async () => {
    const { active, room } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.companyNoiseSuppression).toBe(true)
    expect(active.moderator).toBe(false)
    await active.companyNoiseChanged(false)
    expect(active.companyNoiseSuppression).toBe(false)
    expect(room.applied.length).toBeGreaterThan(1)
  })

  it('sound that cannot resume shows the "click to hear the call" banner', async () => {
    const { active, room, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    room.resumeResult = false
    env.doc.show('visible')
    await vi.waitFor(() => expect(active.audioBlocked).toBe(true))
    room.resumeResult = 'NotAllowedError'
    room.emit({ type: 'audio', blocked: false })
    env.doc.show('visible')
    await vi.waitFor(() => expect(active.audioBlocked).toBe(true))
  })

  it('during the call the system media controls show it as playing; leaving clears them and releases the wake lock', async () => {
    const { active, env } = setup()
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(env.mediaSession.title).toBe('Ann Example, Ben Example')
    expect(env.mediaSession.playing).toBe(true)
    await vi.waitFor(() => expect(env.wakeLock.held).toBe(1))
    await active.hangUp()
    expect(env.mediaSession.playing).toBe(false)
    expect(env.mediaSession.title).toBeNull()
    await vi.waitFor(() => expect(env.wakeLock.held).toBe(0))
    expect(env.doc.listening).toBe(0)
  })

  it('a browser without media session or wake lock still runs the call', async () => {
    const { active } = setup({ env: { mediaSession: null, wakeLock: null } })
    active.open(fakeCall(), 'ann')
    await settled(active)
    expect(active.state.phase).toBe('connected')
  })
})
