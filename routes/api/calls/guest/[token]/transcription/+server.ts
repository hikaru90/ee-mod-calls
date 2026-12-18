import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { guestRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** Public: the guest turns the transcription of their own microphone on or off (`{ on }`). */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute('A guest turning their transcription on or off', { request, locals }, _deps.service, async (s) => {
    const { on } = await readJson(request)
    return { call: await s.guestSetTranscription(params.token, on as boolean) }
  })
