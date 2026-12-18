import { describe, expect, it, vi } from 'vitest'
import { CallPresence, type PresenceChannel, type PresenceMessage } from 'eigen-sdk/official/ui'
import { ActiveCall } from './active-call.svelte'
import { FakeRoom, fakeCall, fakeEnv, fakeToken } from './fake-room-fixtures'

// Ported from the core's src/lib/calls/call-presence.spec.ts: the core keeps CallPresence's own protocol
// specs; this one checks Calls' real ActiveCall against it (the SDK's CallPresence, the one the call page uses).

/** A BroadcastChannel stand-in: a message reaches every other tab's channel, never the sender's. */
function bus() {
  const members = new Set<{ deliver: (m: PresenceMessage) => void }>()
  const sent: PresenceMessage[] = []
  const open = (): PresenceChannel => {
    const fns: Array<(e: MessageEvent<PresenceMessage>) => void> = []
    const me = { deliver: (m: PresenceMessage) => fns.forEach((fn) => fn({ data: m } as MessageEvent<PresenceMessage>)) }
    members.add(me)
    return {
      postMessage(m) {
        sent.push(m)
        for (const other of members) if (other !== me) other.deliver(structuredClone(m))
      },
      addEventListener: (_type, fn) => fns.push(fn),
      close: () => members.delete(me),
    }
  }
  return { open, sent }
}

describe('CallPresence with a real ActiveCall', () => {
  it('tracks a real ActiveCall: here while joining and connected, gone after hanging up', async () => {
    const b = bus()
    const main = new CallPresence()
    main.connect(b.open)
    const callTab = new CallPresence()
    callTab.connect(b.open)
    const room = new FakeRoom()
    const active = new ActiveCall({
      client: { accept: vi.fn(async () => fakeCall()), token: vi.fn(async () => fakeToken), hangup: vi.fn(async () => fakeCall()), get: vi.fn(async () => fakeCall()) },
      createRoom: async () => room,
      env: () => fakeEnv(),
    })
    callTab.track(active)
    active.open(fakeCall({ title: 'Design review' }), 'ann')
    expect(main.current).toEqual({ id: 'call-1', title: 'Design review' })
    await vi.waitFor(() => expect(active.state.phase).toBe('connected'))
    expect(main.current?.id).toBe('call-1')
    await active.hangUp()
    expect(main.current).toBeNull()
  })
})
