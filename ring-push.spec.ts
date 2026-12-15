import type { CallDto } from './published/wire'
import { describe, expect, it } from 'vitest'
import { meetingNotice, ringNotification, ringTag, waitingNotification } from './ring-push'

const call = (over: Partial<CallDto>) => ({ id: 'c1', startedByName: 'Ann Example', contextKind: 'dm', title: 'Ann, Ben', ...over }) as CallDto

describe('the ringing-call notification (wish bfee466e)', () => {
  it('names the caller and the origin, and has Join opening the call', () => {
    expect(ringNotification(call({}), 'en')).toEqual({
      title: 'Ann Example · eigenEnterprise call',
      body: 'Calling you now',
      url: '/calls/c1',
      tag: 'call-c1',
      actions: [{ action: 'join', title: 'Join', url: '/calls/c1' }],
      requireInteraction: true,
    })
  })

  it('in German, and says where for channels and meetings', () => {
    const de = ringNotification(call({ contextKind: 'channel', title: '#general' }), 'de')
    expect(de.title).toBe('Ann Example · eigenEnterprise-Anruf')
    expect(de.body).toBe('Anruf in #general')
    expect(de.actions[0].title).toBe('Beitreten')
    expect(ringNotification(call({ contextKind: 'meeting', title: 'Weekly' }), 'en').body).toBe('Weekly')
    expect(ringTag('c1')).toBe('call-c1')
  })
})

describe('the "they are waiting for you" notification (wish round 12-10)', () => {
  const p = (userId: string, name: string, inRoom: boolean) => ({ userId, name, inRoom }) as CallDto['participants'][number]
  it('names who is in (guests too, not me), its own tag, Join opens the call', () => {
    const c = call({ title: 'Weekly', contextKind: 'meeting', participants: [p('ann', 'Ann', true), p('guest:g1', 'Kim Kunde', true), p('ben', 'Ben', false)] })
    expect(waitingNotification(c, 'ben', 'en')).toEqual({
      title: 'Weekly · eigenEnterprise call',
      body: 'Already in the call: Ann, Kim Kunde',
      url: '/calls/c1',
      tag: 'call-waiting-c1',
      actions: [{ action: 'join', title: 'Join', url: '/calls/c1' }],
    })
    const many = call({ participants: [p('a', 'A', true), p('b', 'B', true), p('c', 'C', true), p('d', 'D', true)] })
    expect(waitingNotification(many, 'x', 'de').body).toBe('Schon im Call: A, B (+2)')
  })
})

describe('a planned meeting\'s bell notice (wish 82d4a652)', () => {
  const meeting = { id: 'c1', title: 'Kick-off', startedByName: 'Ann', scheduledStart: '2026-12-20T09:00:00.000Z' } as CallDto
  it('added and moved open the call; a move is a new notice per new start; called off opens Calls', () => {
    expect(meetingNotice('added', meeting, 'en', 'UTC')).toMatchObject({ key: 'call:c1:added', title: 'Ann added you to a meeting', href: '/calls/c1' })
    expect(meetingNotice('moved', meeting, 'de', 'UTC')).toMatchObject({ key: 'call:c1:moved:2026-12-20T09:00:00.000Z', title: 'Ann hat ein Meeting verschoben' })
    expect(meetingNotice('cancelled', meeting, 'en', 'UTC')).toMatchObject({ key: 'call:c1:cancelled', href: '/calls' })
    expect(meetingNotice('added', meeting, 'en', 'UTC').detail).toContain('Kick-off')
  })
})
