import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST (calls.transcript_summary): after the call, a summary of its whole transcript — for someone who was in it, generated on this request, kept for them, posted nowhere. */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Writing the summary of a call', { request, locals }, _deps.service, (userId, s) =>
    s.transcriptSummary(userId, params.id),
  )
