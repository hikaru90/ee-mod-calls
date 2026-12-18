import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST: after the call, a recap of what the Company Brain heard — for whoever switched it on, generated on this request, posted nowhere. */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Writing the Company Brain recap of a call', { request, locals }, _deps.service, (userId, s) =>
    s.brainRecap(userId, params.id),
  )
