import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** Answer the call (then fetch a token to join the room). */
export const POST: RequestHandler = ({ locals, params }) =>
  callsRoute('Accepting a call', locals.user, _deps.service, async (userId, s) => ({
    call: await s.accept(userId, params.id),
  }))
