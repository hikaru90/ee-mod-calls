import type { CallDto } from '$lib/calls/wire'
import { describe, expect, it } from 'vitest'
import { ringNotification, ringTag } from './ring-push'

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
