import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../http'
import { CallsError } from '../../../../../errors'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** Mute someone's microphone in a live call ({ identity }): myself, or anyone as an admin — calls.mute (wish 94e80c70). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Muting someone in a call', { request, locals }, _deps.service, async (userId, s) => {
    const body = await readJson(request)
    if (typeof body.identity !== 'string' || body.identity === '') throw new CallsError('invalid', 'calls_err_not_in_call')
    return s.muteParticipant(userId, params.id, body.identity)
  })
