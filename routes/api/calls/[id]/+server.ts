import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../live')).liveCallsService(),
}

/** One call, as the signed-in person may see it. */
export const GET: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Loading a call', { request, locals }, _deps.service, async (userId, s) => ({
    call: await s.get(userId, params.id),
  }))
