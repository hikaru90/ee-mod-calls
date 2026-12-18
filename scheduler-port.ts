import type { CallsScheduler, CallTranscriptLine } from './published/ports'
import type { CallTranscriptDto } from './published/wire'
import { personLocale } from 'eigen-sdk/official'

/**
 * The `calls.scheduler` port Calls gives Calendar (plan/calendar.md K3, plan/phase-module-releases.md
 * §11): a call on an event is booked through Calls' own schedule (the same service call as
 * calls.schedule and the New call dialog, as the same person), and a linked call must be one the
 * person is in. Calls provides it from official.ts (ports()).
 * A Calls refusal (CallsError) comes back as its code and sentence, in the person's language; Calendar shows it.
 * After the call (wish: summaries and transcripts in the calendar) Calendar reads the call's recap
 * and transcript through it, as the same person and under the same rules as calls.recap_get and
 * calls.transcript_read.
 */
export function transcriptLines(view: Pick<CallTranscriptDto, 'segments' | 'chat'>): CallTranscriptLine[] {
  const said: CallTranscriptLine[] = view.segments.map((s) => ({ kind: 'speech', at: s.startedAt, speakerName: s.speakerName, text: s.text, image: false }))
  const written: CallTranscriptLine[] = view.chat.map((c) => ({ kind: 'chat', at: c.createdAt, speakerName: c.authorName, text: c.body, image: c.image !== null }))
  return [...said, ...written].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

export function callsSchedulerPort(): CallsScheduler {
  const service = async () => (await import('./live')).liveCallsService()
  return {
    async book(userId, input) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        const out = await calls.schedule(
          { kind: 'user', userId },
          {
            userIds: input.memberIds,
            guests: input.guests.length > 0 ? input.guests : undefined,
            title: input.title,
            startsAt: input.startsAt,
            durationMinutes: input.durationMinutes,
            externalUrl: input.externalUrl,
            timeZone: input.timeZone,
            agenda: input.agenda,
            // The event booking it already carries the call (wish 1f63200c: no second event).
            fromCalendarEvent: true,
          },
        )
        return { ok: true, callId: out.call.id, invited: out.invitations.length }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async inviteGuests(userId, callId, input) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        const out = await calls.inviteGuests(userId, callId, { guests: input.guests, timeZone: input.timeZone })
        return { ok: true, invited: out.invitations.length }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async reschedule(userId, callId, input) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        await calls.reschedule(userId, callId, input)
        return { ok: true }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async cancel(userId, callId) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        await calls.cancel(userId, callId)
        return { ok: true }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async recap(userId, callId) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        const out = await calls.callRecap(userId, callId)
        return { ok: true, title: out.title, recap: out.recap }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async transcript(userId, callId) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        return { ok: true, lines: transcriptLines(await calls.transcript(userId, callId)) }
      } catch (err) {
        if (err instanceof CallsError) return { ok: false, code: err.code, message: err.sentence(await personLocale(userId)) }
        throw err
      }
    },
    async canJoin(userId, callId) {
      const calls = await service()
      const { CallsError } = await import('./errors')
      try {
        await calls.get(userId, callId)
        return true
      } catch (err) {
        if (err instanceof CallsError && (err.code === 'not_found' || err.code === 'forbidden'))
          return false
        throw err
      }
    },
  }
}
