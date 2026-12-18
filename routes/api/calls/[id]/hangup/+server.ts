import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** Leave the call (the caller hanging up a call that is still ringing cancels it: missed). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Hanging up a call', { request, locals }, _deps.service, async (userId, s) => ({
    call: await s.hangup(userId, params.id),
  }))
