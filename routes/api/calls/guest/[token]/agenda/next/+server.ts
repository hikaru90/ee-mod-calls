import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../../http'
import { guestRoute } from '../../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../../live')).liveCallsService(),
}

/** Public: a guest in the call starts the next agenda point (`{ pointId? }`). */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute('A guest starting the next agenda point', { request, locals }, _deps.service, async (s) => {
    const { pointId } = await readJson(request)
    return { call: await s.guestAgendaNext(params.token, pointId) }
  })
