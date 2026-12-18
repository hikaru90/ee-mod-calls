import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { guestRoute } from '../../../calls-route'
import { readTranscriptChunk } from '../../../transcript-chunk'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/**
 * Public (the link is the proof): one chunk of the guest's own microphone →
 * `{ segment }` of the transcript, spoken by the guest, billed to the host.
 */
export const POST: RequestHandler = async ({ params, request, locals }) => {
  const chunk = await readTranscriptChunk({ request, locals })
  return guestRoute("Transcribing a chunk of a guest's microphone", { request, locals }, _deps.service, (s) =>
    s.guestTranscribeChunk(params.token, chunk),
  )
}
