import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST `{ pointId? }`: the time cut — the next agenda point starts now (calls.agenda_next). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Starting the next agenda point in a call', { request, locals }, _deps.service, async (userId, s) => {
    const { pointId } = await readJson(request)
    return { call: await s.agendaNext(userId, params.id, pointId) }
  })
