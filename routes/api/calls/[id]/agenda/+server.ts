import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../http'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** GET: the call's agenda and the time spent per point (calls.agenda_read). */
export const GET: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Reading the agenda of a call', { request, locals }, _deps.service, (userId, s) => s.agenda(userId, params.id))

/** PUT `{ agenda: [{ id?, title, plannedMinutes? }] }`: the whole agenda in order (calls.agenda_set). */
export const PUT: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Editing the agenda of a call', { request, locals }, _deps.service, async (userId, s) => {
    const { agenda } = await readJson(request)
    return { call: await s.setAgenda(userId, params.id, agenda) }
  })
