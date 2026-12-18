import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/**
 * A LiveKit join token for this call's room (identity = the signed-in person,
 * ~10 minutes) and the wss:// URL to connect to. Only for people who accepted.
 */
export const GET: RequestHandler = ({ locals, params, request }) =>
  callsRoute(
    "Getting a join token for a call's room",
    { request, locals },
    _deps.service,
    async (userId, s) => {
      const token = await s.token(userId, params.id)
      return new Response(JSON.stringify(token), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      })
    },
  )
