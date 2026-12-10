import { describe, expect, it } from 'vitest'
import { fixture } from './test-fixtures'

/** Wish round 12-10: people are in a scheduled call I am invited to and I am not — alert me once. */
async function booked(f: ReturnType<typeof fixture>, userIds: string[]) {
  const startsAt = new Date(f.clock.now().getTime() + 5 * 60_000)
  const out = await f.service.schedule(f.user('ann'), { userIds, startsAt, timeZone: 'UTC' })
  return { id: out.call.id, room: `ee-call-${out.call.id}` }
}

describe('waiting notices (wish round 12-10)', () => {
  it('tells the invitees who are not in once somebody is, once per call per person', async () => {
    const f = fixture()
    const { id, room } = await booked(f, ['ben', 'cat'])
    expect(f.waits).toEqual([])
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    expect(f.waits).toEqual([{ callId: id, userIds: ['ben', 'cat'] }])
    // ann leaves and comes back: no second alert
    await f.service.applyWebhook({ kind: 'participant_left', room, identity: 'ann' })
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
    expect(f.waits).toHaveLength(1)
  })

  it('never alerts someone who declined, nor the people in the room', async () => {
    const f = fixture()
    const { id, room } = await booked(f, ['ben', 'cat'])
    await f.service.decline('cat', id)
    await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
    expect(f.waits).toEqual([{ callId: id, userIds: ['ann'] }])
  })
})
