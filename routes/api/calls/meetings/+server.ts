import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson, scheduleInputOf } from '../../../../http'
import { callsRoute } from '../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../live')).liveCallsService(),
}

/**
 * The New call dialog (proposal 844bab56): a meeting with guests by email
 * and/or colleagues, now or booked, with a duration — or on another
 * provider's link. Returns the call, every guest's personal link (once, to
 * copy) and whether company email is set up.
 */
export const POST: RequestHandler = ({ locals, request }) =>
  callsRoute(
    'Scheduling a call from the New call dialog',
    { request, locals },
    _deps.service,
    async (userId, s) => {
      const out = await s.schedule(
        { kind: 'user', userId },
        scheduleInputOf(await readJson(request)),
      )
      return new Response(JSON.stringify(out), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      })
    },
  )
