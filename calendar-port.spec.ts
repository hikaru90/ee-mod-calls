import { describe, expect, it } from 'vitest'
import { TestToolError } from 'eigen-sdk/official/test-kernel'
import { calendarOverPort } from './live'

/** Calls ↔ Calendar (wish 1f63200c): the `calendar.call-events` port as Calls reaches it. */
const event = { callId: 'c1', title: 'Sync', startsAt: new Date(0), endsAt: new Date(60_000), timeZone: 'UTC', memberIds: [], notes: null }

describe('placing a call in the calendar over the port', () => {
  it('placed', async () => {
    const cal = calendarOverPort(async <T>() => ({ place: async () => ({ ok: true, eventId: 'e1' }) }) as T)
    expect(await cal.place('ann', event)).toBe('placed')
  })

  it('Calendar not installed or switched off: off', async () => {
    const cal = calendarOverPort(async () => {
      throw new TestToolError('port_unavailable', 'Port calendar.call-events is not available')
    })
    expect(await cal.place('ann', event)).toBe('off')
  })

  it('Calendar refusing: thrown with its sentence; any other failure stays itself', async () => {
    const refusing = calendarOverPort(async <T>() => ({ place: async () => ({ ok: false, message: 'Give the event a title.' }) }) as T)
    await expect(refusing.place('ann', event)).rejects.toThrow('Calendar: Give the event a title.')
    const broken = calendarOverPort(async () => {
      throw new Error('boom')
    })
    await expect(broken.place('ann', event)).rejects.toThrow('boom')
  })
})
