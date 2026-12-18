import { describe, expect, it } from 'vitest'
import { fakeCall } from './fake-room-fixtures'
import { canInviteGuests } from './invite-guests'

describe('the invite option in a call (wish 698d3cd3)', () => {
  it('a 1:1 (DM) call: both people in it see it', () => {
    const call = fakeCall({ contextKind: 'dm', state: 'active', startedBy: 'ben' }, 'accepted')
    expect(canInviteGuests(call, 'ann')).toBe(true)
    expect(canInviteGuests({ ...call, participants: call.participants.map((p) => ({ ...p, response: 'accepted' as const })) }, 'ben')).toBe(true)
  })

  it('a booked meeting: only its host', () => {
    const call = fakeCall({ contextKind: 'meeting', state: 'scheduled', startedBy: 'ben', scheduledEnd: '2026-11-11T10:00:00.000Z' }, 'accepted')
    expect(canInviteGuests(call, 'ben')).toBe(true)
    expect(canInviteGuests(call, 'ann')).toBe(false)
  })

  it('never on another service’s call or a call that is over', () => {
    expect(canInviteGuests(fakeCall({ state: 'active', externalUrl: 'https://zoom.us/j/1', scheduledEnd: '2026-11-11T10:00:00.000Z', startedBy: 'ann' }, 'accepted'), 'ann')).toBe(false)
    expect(canInviteGuests(fakeCall({ state: 'ended' }, 'accepted'), 'ann')).toBe(false)
  })
})
