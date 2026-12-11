import type { CallDto } from './published/wire'
import { describe, expect, it } from 'vitest'
import { ringNotification, ringTag, waitingNotification } from './ring-push'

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
