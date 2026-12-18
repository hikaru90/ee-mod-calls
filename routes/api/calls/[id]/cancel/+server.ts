import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** calls.cancel: the organiser calls off a planned meeting nobody joined yet (colleagues notified, guests mailed). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Calling off a meeting', { request, locals }, _deps.service, async (userId, s) => await s.cancel(userId, params.id))
