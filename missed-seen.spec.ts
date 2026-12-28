import { describe, expect, it, vi } from 'vitest'
import { bindTestReaderLocale } from 'eigen-sdk/official/test-kernel'
import * as seenRoute from './routes/api/calls/missed-seen/+server'
import { bindCallsTestHosts, fixture } from './test-fixtures'
import { createCallsTools } from './tools'
import { markMissedSeen } from './ui/missed-seen'

bindTestReaderLocale('en')
bindCallsTestHosts()

/** Ann rings Ben in their DM and gives up: Ben missed it. */
async function missedCall(f: ReturnType<typeof fixture>) {
  const call = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
  f.clock.tick(5_000)
  await f.service.end(f.user('ann'), call.id)
  f.clock.tick(60_000)
  return call.id
}

describe('missed calls are seen once their person looked at them (wish 59c52197)', () => {
  it('stores the time for that person only, and tells their open tabs once', async () => {
    const f = fixture()
    const id = await missedCall(f)
    expect(await f.service.missedSeenAt('ben')).toBeNull()
    const { missedSeenAt } = await f.service.markMissedSeen('ben')
    expect(missedSeenAt).toBe(f.clock.now().toISOString())
    expect(await f.service.missedSeenAt('ben')).toBe(missedSeenAt)
    expect(await f.service.missedSeenAt('ann')).toBeNull()
    expect(f.seen).toEqual([{ userId: 'ben', callId: id }])

    // Nothing new: nothing stored, nobody told.
    f.clock.tick(60_000)
    expect(await f.service.markMissedSeen('ben')).toEqual({ missedSeenAt })
    expect(f.seen).toHaveLength(1)

    // The next missed call is a new one.
    const next = await missedCall(f)
    expect((await f.service.markMissedSeen('ben')).missedSeenAt).toBe(f.clock.now().toISOString())
    expect(f.seen.at(-1)).toEqual({ userId: 'ben', callId: next })
  })

  it('has nothing to mark for whoever called, or for a call that still rings', async () => {
    const f = fixture()
    await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    expect(await f.service.markMissedSeen('ben')).toEqual({ missedSeenAt: null })
    await f.service.expireRinging()
    expect(await f.service.markMissedSeen('ann')).toEqual({ missedSeenAt: null })
    expect(f.seen).toEqual([])
  })

  it('a failed notice to the tabs does not fail the mark', async () => {
    const f = fixture()
    await missedCall(f)
    f.deps.ring.missedSeen = async () => {
      throw new Error('push down')
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await f.service.markMissedSeen('ben')).missedSeenAt).not.toBeNull()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('is a tool and a route: calls.list then says when', async () => {
    const f = fixture()
    await missedCall(f)
    const tools = createCallsTools({ service: async () => f.service, createTask: async () => ({ taskId: 't' }) })
    const run = (name: string) =>
      tools.find((t) => t.name === name)!.handler({ principal: { id: 'ben', kind: 'human', roles: ['member'] }, requestId: 'r' } as never, {})
    const at = f.clock.now().toISOString()
    expect(await run('calls.mark_missed_seen')).toEqual({ missed_seen_at: at })
    expect(await run('calls.list')).toMatchObject({ missed_seen_at: at })

    seenRoute._deps.service = async () => f.service
    const event = (user: { id: string } | null) =>
      ({ locals: { user }, request: new Request('http://os.test/api/calls/missed-seen', { method: 'POST' }) }) as never
    expect((await seenRoute.POST(event(null))).status).toBe(401)
    expect(await (await seenRoute.POST(event({ id: 'ben' }))).json()).toEqual({ missedSeenAt: at })
  })

  it('the page marks only while it can be seen', async () => {
    const fetchFn = vi.fn(async () => new Response('{}'))
    await markMissedSeen(() => false, fetchFn)
    expect(fetchFn).not.toHaveBeenCalled()
    await markMissedSeen(() => true, fetchFn)
    expect(fetchFn).toHaveBeenCalledWith('/api/calls/missed-seen', expect.objectContaining({ method: 'POST' }))
  })
})
