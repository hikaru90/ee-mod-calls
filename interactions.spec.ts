import { afterEach, describe, expect, it, vi } from 'vitest'
import { CALLS_LEDGER_BATCH, callInteractions, callsReporter } from './interactions'
import { MemoryCallsDirectory, MemoryCallsStore } from './memory-store'
import { addGuests, guestIdentity, newCall } from './state'
import type { CallPerson, CallRecord, Guest } from './store'
import { fixture } from './test-fixtures'
import { memoryInteractions } from 'eigen-sdk/official/test-kernel'

/** Calls → the core's interaction ledger (CRM groundwork C0; interactions.ts). */

const min = (n: number) => n * 60_000
const tokenOf = (url: string) => decodeURIComponent(url.split('/join/')[1]!)
const rowsOf = (f: { ledger: ReturnType<typeof memoryInteractions> }) =>
  [...f.ledger.rows.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a call that is over is reported', () => {
  it('a DM call both people were in: one interaction each, the same exchange (the call id), at the first join', async () => {
    const f = fixture()
    const call = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    const room = `ee-call-${call.id}`
    const began = f.clock.now()
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    f.clock.tick(5_000)
    await f.service.accept('ben', call.id)
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
    expect(f.ledger.rows.size).toBe(0) // live: nothing yet
    f.clock.tick(min(10))
    expect((await f.service.hangup('ann', call.id)).state).toBe('ended')
    const rows = rowsOf(f)
    expect(rows.map((r) => [r.sourceId, r.memberUserId, r.via])).toEqual([
      [`${call.id}:ann`, 'ann', 'ann@co.test'],
      [`${call.id}:ben`, 'ben', 'ben@co.test'],
    ])
    for (const r of rows) {
      expect(r).toMatchObject({ sourceModule: 'calls', sourceKind: 'call', direction: 'internal', exchangeId: call.id, occurredAt: began })
      expect(r.participants).toEqual([
        { address: 'ann@co.test', role: 'guest' },
        { address: 'ben@co.test', role: 'guest' },
      ])
    }
    // Live reports wake co-workers (interactions.recorded).
    expect(f.ledger.recorded).toHaveLength(2)
    // The ledger counts the call once for each of them.
    const [summary] = await f.ledger.summary(['ben@co.test'], f.clock.now())
    expect(summary).toMatchObject({ lastInteractionAt: began, internal: 1 })
  })

  it('a meeting with a guest: only who joined is in it, the guest by their invited address; outbound', async () => {
    const f = fixture()
    const out = await f.service.schedule(f.user('ann'), { userIds: ['ben', 'cat'], guests: ['Kunde@Example.org'], timeZone: 'UTC' })
    const room = `ee-call-${out.call.id}`
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    f.clock.tick(min(2))
    const joined = await f.service.guestJoin(tokenOf(out.invitations[0]!.url), 'Ony Kunde')
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: joined.identity })
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
    // cat was invited and never joined.
    f.clock.tick(min(30))
    expect((await f.service.end(f.user('ann'), out.call.id)).state).toBe('ended')
    const rows = rowsOf(f)
    expect(rows.map((r) => r.memberUserId)).toEqual(['ann', 'ben'])
    for (const r of rows) {
      expect(r.direction).toBe('outbound')
      expect(r.participants.map((p) => p.address).sort()).toEqual(['ann@co.test', 'ben@co.test', 'kunde@example.org'])
    }
    // What the CRM reads for the guest: last interaction, with both members.
    const [summary] = await f.ledger.summary(['kunde@example.org'], f.clock.now())
    expect(summary).toMatchObject({ outbound: 1, last30Days: 1 })
    expect(summary!.members.map((m) => m.memberUserId).sort()).toEqual(['ann', 'ben'])
  })

  it('a call only one person was in is no interaction: unanswered, declined, a window that closed', async () => {
    const f = fixture()
    const missed = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    await f.service.applyWebhook({ kind: 'participant_joined', room: `ee-call-${missed.id}`, identity: 'ann' })
    expect((await f.service.hangup('ann', missed.id)).state).toBe('missed')
    const declined = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    await f.service.applyWebhook({ kind: 'participant_joined', room: `ee-call-${declined.id}`, identity: 'ann' })
    expect((await f.service.decline('ben', declined.id)).state).toBe('declined')
    const meeting = await f.service.schedule(f.user('ann'), { guests: ['kunde@example.org'], timeZone: 'UTC' })
    f.clock.tick(min(60 + 15))
    expect(await f.service.expireWindows()).toBe(1)
    expect(f.ledger.rows.size).toBe(0)
    expect(f.store.records.get(meeting.call.id)!.call.state).toBe('missed')
  })

  it('a member who keeps their calls out is skipped by the ledger; the other member’s copy is stored', async () => {
    const f = fixture()
    f.ledger.optOut('ben')
    const call = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    const room = `ee-call-${call.id}`
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    await f.service.accept('ben', call.id)
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
    await f.service.hangup('ben', call.id)
    expect(rowsOf(f).map((r) => r.memberUserId)).toEqual(['ann'])
  })

  it('the ledger failing never fails ending the call: logged with the call id, no address', async () => {
    const f = fixture()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    f.ledgerState.failing = true
    const call = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
    const room = `ee-call-${call.id}`
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    await f.service.accept('ben', call.id)
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
    expect((await f.service.hangup('ann', call.id)).state).toBe('ended')
    expect(f.logged.map((l) => l.outcome)).toEqual(['ended'])
    const line = logged.mock.calls.find(([m]) => String(m).includes('interaction ledger'))
    expect(line?.[1]).toEqual({ callId: call.id, error: 'ledger down' })
    expect(JSON.stringify(logged.mock.calls)).not.toContain('@co.test')
    // The backfill repairs it.
    f.ledgerState.failing = false
    expect(await f.reporter.backfill({ memberUserId: null })).toEqual({ call: 2 })
    expect(rowsOf(f)).toHaveLength(2)
  })
})

describe('callInteractions (one call → its reports)', () => {
  const t0 = new Date('2026-12-01T10:00:00Z')
  const at = (m: number) => new Date(t0.getTime() + min(m))
  const people = new Map<string, CallPerson>([
    ['ann', { id: 'ann', name: 'Ann', email: 'Ann@Co.test' }],
    ['ben', { id: 'ben', name: 'Ben', email: 'ben@co.test' }],
  ])
  const meeting = (): CallRecord =>
    newCall({ id: 'c1', roomName: 'ee-call-c1', contextKind: 'meeting', contextId: null, title: 'M', startedBy: 'ann', startedByParticipant: true, invitees: ['ben', 'gone'], now: t0, window: { start: t0, end: at(60) } })
  const guest = (id: string, email: string): Guest => ({ id, callId: 'c1', email, tokenHash: `h-${id}`, invitedBy: 'ann', invitedAt: t0, displayName: 'G', revokedAt: null })
  const over = (rec: CallRecord, joins: Record<string, number>): CallRecord => ({
    ...rec,
    call: { ...rec.call, state: 'ended', endedAt: at(90) },
    participants: rec.participants.map((p) => (p.userId in joins ? { ...p, joinedAt: at(joins[p.userId]!), leftAt: at(90) } : p)),
  })

  it('nothing while the call is live', () => {
    const rec = meeting()
    expect(callInteractions({ ...rec, participants: rec.participants.map((p) => ({ ...p, joinedAt: t0 })) }, people)).toEqual([])
  })

  it('a member no longer in the company has no address: left out, and no report of theirs', () => {
    const reports = callInteractions(over(meeting(), { ann: 3, ben: 1, gone: 2 }), people)
    expect(reports.map((r) => r.memberUserId)).toEqual(['ann', 'ben'])
    expect(reports[0]!.participants.map((p) => p.address)).toEqual(['ann@co.test', 'ben@co.test'])
    expect(reports[0]!.occurredAt).toEqual(at(1)) // the first join, whoever it was
    expect(reports[0]!.via).toBe('ann@co.test')
  })

  it('a member alone with someone who left the company is no interaction (one identifiable person)', () => {
    expect(callInteractions(over(meeting(), { ann: 0, gone: 1 }), people)).toEqual([])
  })

  it('guests without a member of ours in the call are no interaction of ours', () => {
    const rec = addGuests(meeting(), [guest('g1', 'a@x.test'), guest('g2', 'b@y.test')], t0)
    expect(callInteractions(over(rec, { [guestIdentity('g1')]: 5, [guestIdentity('g2')]: 6 }), people)).toEqual([])
  })

  it('a guest invited at a member’s own address reads as the company’s: internal', () => {
    const rec = addGuests(meeting(), [guest('g1', 'BEN@co.test')], t0)
    const reports = callInteractions(over(rec, { ann: 0, [guestIdentity('g1')]: 1 }), people)
    expect(reports.map((r) => [r.memberUserId, r.direction])).toEqual([['ann', 'internal']])
  })
})

describe('the backfill (interactions.backfill)', () => {
  const people: CallPerson[] = [
    { id: 'ann', name: 'Ann', email: 'ann@co.test' },
    { id: 'ben', name: 'Ben', email: 'ben@co.test' },
  ]
  const t0 = new Date('2026-11-01T09:00:00Z')
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  async function seeded(count: number, live = 0) {
    const store = new MemoryCallsStore()
    for (let n = 1; n <= count + live; n++) {
      const rec = newCall({ id: id(n), roomName: `ee-call-${n}`, contextKind: 'meeting', contextId: null, title: 'M', startedBy: 'ann', startedByParticipant: true, invitees: ['ben'], now: t0 })
      const isLive = n > count
      await store.insert({
        ...rec,
        call: isLive ? { ...rec.call, state: 'active' } : { ...rec.call, state: 'ended', endedAt: new Date(t0.getTime() + min(30)) },
        participants: rec.participants.map((p) => ({ ...p, joinedAt: new Date(t0.getTime() + n * 1000) })),
      })
    }
    const ledger = memoryInteractions()
    const reporter = callsReporter({ store, directory: new MemoryCallsDirectory(people), ledger: { report: (r, o) => ledger.report('calls', r, o) } })
    return { store, ledger, reporter }
  }

  it('reports every call that is over, page by page, as history (no interactions.recorded); live calls wait for their end', async () => {
    const { ledger, reporter } = await seeded(CALLS_LEDGER_BATCH + 3, 2)
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ call: (CALLS_LEDGER_BATCH + 3) * 2 })
    expect(ledger.rows.size).toBe((CALLS_LEDGER_BATCH + 3) * 2)
    expect(ledger.recorded).toEqual([])
    // Idempotent: run again, the same rows.
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ call: (CALLS_LEDGER_BATCH + 3) * 2 })
    expect(ledger.rows.size).toBe((CALLS_LEDGER_BATCH + 3) * 2)
  })

  it('one member’s run reports only their own copies', async () => {
    const { ledger, reporter } = await seeded(3)
    expect(await reporter.backfill({ memberUserId: 'ben' })).toEqual({ call: 3 })
    expect([...ledger.rows.values()].every((r) => r.memberUserId === 'ben')).toBe(true)
  })

  it('reporting a live call is a bug, said loudly', async () => {
    const { store, reporter } = await seeded(0, 1)
    await expect(reporter.reportCall((await store.get(id(1)))!)).rejects.toThrow(/not over/)
  })
})

describe('MemoryCallsStore.scanOver', () => {
  it('pages calls that are over by id, after the cursor', async () => {
    const store = new MemoryCallsStore()
    const t0 = new Date('2026-11-01T09:00:00Z')
    for (const [n, state] of [[3, 'ended'], [1, 'missed'], [2, 'ringing'], [4, 'declined']] as const) {
      const rec = newCall({ id: `c${n}`, roomName: `r${n}`, contextKind: 'meeting', contextId: null, title: 'M', startedBy: 'ann', startedByParticipant: true, invitees: [], now: t0 })
      await store.insert({ ...rec, call: { ...rec.call, state } })
    }
    expect((await store.scanOver(null, 2)).map((r) => r.call.id)).toEqual(['c1', 'c3'])
    expect((await store.scanOver('c3', 2)).map((r) => r.call.id)).toEqual(['c4'])
  })
})
