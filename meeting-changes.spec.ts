import { describe, expect, it } from 'vitest'
import { CallsError } from './errors'
import { hashGuestToken } from './guests'
import { fixture } from './test-fixtures'

/**
 * A planned meeting after booking: colleagues told they were added (wish 82d4a652), the organiser
 * calls it off (calls.cancel, wish 20c4a0ab) or moves it (calls.reschedule; Calendar's port, wish f44d2867).
 */

const min = (n: number) => n * 60_000
const tokenOf = (url: string) => decodeURIComponent(url.split('/join/')[1]!)

async function booked(f: ReturnType<typeof fixture>) {
  const startsAt = new Date(f.clock.now().getTime() + min(120))
  return f.service.schedule(f.user('ann'), { userIds: ['ben'], guests: ['kunde@example.org'], startsAt, durationMinutes: 30, title: 'Kick-off', timeZone: 'UTC' })
}

describe('colleagues added to a meeting', () => {
  it('each added colleague is told (not the organiser); one rung right away is not told twice', async () => {
    const f = fixture()
    const later = await booked(f)
    expect(f.meetings).toEqual([{ kind: 'added', callId: later.call.id, userIds: ['ben'] }])
    f.meetings.length = 0
    await f.service.schedule(f.user('ann'), { userIds: ['ben'], timeZone: 'UTC' })
    expect(f.meetings).toEqual([])
  })
})

describe('calls.cancel', () => {
  it('the organiser calls off a planned meeting: gone from the lists, colleagues notified, guests mailed', async () => {
    const f = fixture()
    const out = await booked(f)
    f.meetings.length = 0
    f.mail.sent.length = 0
    const res = await f.service.cancel('ann', out.call.id)
    expect(res.call.state).toBe('cancelled')
    expect(res.guestsMailed).toBe(1)
    expect(f.mail.sent.map((m) => [m.to, m.subject])).toEqual([['kunde@example.org', 'Cancelled: Kick-off (video call with Ann Example)']])
    expect(f.meetings).toEqual([{ kind: 'cancelled', callId: out.call.id, userIds: ['ben'] }])
    expect(await f.service.liveViews('ben')).toEqual([])
    expect((await f.service.list(f.user('ben'))).map((c) => c.id)).not.toContain(out.call.id)
    expect((await f.service.list(f.user('ann'), 50, { includeCancelled: true })).map((c) => c.id)).toContain(out.call.id)
  })

  it('only the organiser; a meeting someone joined, or one that is over, refuses', async () => {
    const f = fixture()
    const out = await booked(f)
    await expect(f.service.cancel('ben', out.call.id)).rejects.toMatchObject({ code: 'forbidden' })
    const now = await f.service.schedule(f.user('ann'), { guests: ['x@example.org'], timeZone: 'UTC' })
    await f.service.applyWebhook({ kind: 'participant_joined', room: `ee-call-${now.call.id}`, identity: 'ann' })
    await expect(f.service.cancel('ann', now.call.id)).rejects.toBeInstanceOf(CallsError)
    await expect(f.service.cancel('ann', now.call.id)).rejects.toMatchObject({ code: 'conflict' })
  })
})

describe('calls.reschedule', () => {
  it('moves the slot, keeps the people, gives guests a new link by mail and tells colleagues', async () => {
    const f = fixture()
    const out = await booked(f)
    const oldHash = f.store.records.get(out.call.id)!.guests[0]!.tokenHash
    f.meetings.length = 0
    f.mail.sent.length = 0
    const startsAt = new Date(f.clock.now().getTime() + min(24 * 60))
    const res = await f.service.reschedule('ann', out.call.id, { startsAt, durationMinutes: 45, timeZone: 'UTC' })
    expect(res.call).toMatchObject({ state: 'scheduled', scheduledStart: startsAt.toISOString(), scheduledEnd: new Date(startsAt.getTime() + min(45)).toISOString() })
    expect(res.call.participants.map((p) => p.userId)).toEqual(out.call.participants.map((p) => p.userId))
    expect(f.meetings).toEqual([{ kind: 'moved', callId: out.call.id, userIds: ['ben'] }])
    expect(f.mail.sent).toHaveLength(1)
    expect(f.mail.sent[0]!.subject).toBe('New time: Kick-off (video call with Ann Example)')
    const stored = f.store.records.get(out.call.id)!.guests[0]!
    expect(stored.tokenHash).not.toBe(oldHash)
    expect(stored.tokenHash).toBe(hashGuestToken(tokenOf(res.invitations[0]!.url)))
  })

  it('only the organiser, and not a cancelled meeting', async () => {
    const f = fixture()
    const out = await booked(f)
    const startsAt = new Date(f.clock.now().getTime() + min(300))
    await expect(f.service.reschedule('ben', out.call.id, { startsAt, durationMinutes: 30, timeZone: 'UTC' })).rejects.toMatchObject({ code: 'forbidden' })
    await f.service.cancel('ann', out.call.id)
    await expect(f.service.reschedule('ann', out.call.id, { startsAt, durationMinutes: 30, timeZone: 'UTC' })).rejects.toMatchObject({ code: 'conflict' })
  })
})

describe('guest mail from the organiser’s own mailbox (wish 69d2a3f1)', () => {
  it('with a mailbox: invitations go from it (in their Sent) and the result says so', async () => {
    const f = fixture()
    f.mail.mailboxes.set('ann', { id: 'box-ann', address: 'ann@co.test' })
    const out = await booked(f)
    expect(out.sentFrom).toBe('mailbox')
    expect(f.mail.sentFromBox).toEqual([{ userId: 'ann', mailboxId: 'box-ann', to: ['kunde@example.org'], subject: 'Ann Example invited you to a video call: Kick-off' }])
    expect(f.mail.sent).toEqual([])
    const res = await f.service.cancel('ann', out.call.id)
    expect(res.sentFrom).toBe('mailbox')
    expect(f.mail.sentFromBox.at(-1)!.subject).toBe('Cancelled: Kick-off (video call with Ann Example)')
  })

  it('without one: company mail, said plainly; a mailbox refusal is surfaced per guest', async () => {
    const f = fixture()
    expect((await booked(f)).sentFrom).toBe('company')
    f.mail.mailboxes.set('ann', { id: 'box-ann', address: 'ann@co.test' })
    f.mail.refuseFor.add('kunde@example.org')
    const out = await booked(f)
    expect(out.invitations[0]).toMatchObject({ emailed: false, error: expect.stringContaining('the address is suppressed') })
  })
})
