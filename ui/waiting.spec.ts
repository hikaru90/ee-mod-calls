import { describe, expect, it } from 'vitest'
import type { CallDto, CallParticipantDto } from '../published/wire'
import { inTheRoom, waitingForMe } from '../published/waiting'

const p = (userId: string, over: Partial<CallParticipantDto> = {}) =>
  ({ userId, name: userId.toUpperCase(), guest: false, response: 'none', joinedAt: null, leftAt: null, inRoom: false, transcribing: true, ...over }) as CallParticipantDto
const call = (participants: CallParticipantDto[], over: Partial<CallDto> = {}) =>
  ({ id: 'c1', state: 'active', scheduledEnd: '2026-12-10T10:00:00Z', participants, ...over }) as CallDto

describe('waitingForMe (wish round 12-10)', () => {
  it('a scheduled meeting with someone else in, and me never in', () => {
    expect(waitingForMe(call([p('ann', { inRoom: true, joinedAt: 'x' }), p('ben')]), 'ben')).toBe(true)
    expect(waitingForMe(call([p('guest:g', { inRoom: true, joinedAt: 'x', guest: true }), p('ben')]), 'ben')).toBe(true)
  })
  it('not when nobody else is in, I declined, I was in, or the call rings', () => {
    expect(waitingForMe(call([p('ann'), p('ben')], { state: 'scheduled' }), 'ben')).toBe(false)
    expect(waitingForMe(call([p('ann', { inRoom: true }), p('ben', { response: 'declined' })]), 'ben')).toBe(false)
    expect(waitingForMe(call([p('ann', { inRoom: true }), p('ben', { joinedAt: 'x', leftAt: 'y' })]), 'ben')).toBe(false)
    expect(waitingForMe(call([p('ann', { inRoom: true }), p('ben')], { scheduledEnd: null }), 'ben')).toBe(false)
  })
  it('names who is in', () => {
    expect(inTheRoom(call([p('ann', { inRoom: true }), p('ben')]), 'ben')).toBe('ANN')
  })
})
