import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST `{ pointId, done }`: tick an agenda point done or untick it (calls.agenda_tick). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Ticking an agenda point in a call', { request, locals }, _deps.service, async (userId, s) => {
    const { pointId, done } = await readJson(request)
    return { call: await s.agendaTick(userId, params.id, pointId, done) }
  })
