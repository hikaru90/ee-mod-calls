import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** Say no to a ringing call. */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Declining a call', { request, locals }, _deps.service, async (userId, s) => ({
    call: await s.decline(userId, params.id),
  }))
