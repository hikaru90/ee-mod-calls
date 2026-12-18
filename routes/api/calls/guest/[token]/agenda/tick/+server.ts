import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../../http'
import { guestRoute } from '../../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../../live')).liveCallsService(),
}

/** Public: a guest in the call ticks an agenda point done or unticks it (`{ pointId, done }`). */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute('A guest ticking an agenda point', { request, locals }, _deps.service, async (s) => {
    const { pointId, done } = await readJson(request)
    return { call: await s.guestAgendaTick(params.token, pointId, done) }
  })
