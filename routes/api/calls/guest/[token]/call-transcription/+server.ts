import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { guestRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** Public: the guest turns the transcription of the whole call off or back on (`{ on }`). */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute('A guest turning the transcription of the call on or off', { request, locals }, _deps.service, async (s) => {
    const { on } = await readJson(request)
    return { call: await s.guestSetCallTranscription(params.token, on as boolean) }
  })
