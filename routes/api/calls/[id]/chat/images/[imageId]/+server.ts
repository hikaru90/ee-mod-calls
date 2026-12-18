import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { chatImageResponse } from '../../../../../../../http'
import { callsRoute } from '../../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../../live')).liveCallsService(),
}

/** GET: an image of the call's chat, for whoever reads that chat (calls.chat_image). */
export const GET: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Opening an image of a call chat', { request, locals }, _deps.service, async (userId, s) =>
    chatImageResponse(await s.chatImage(userId, params.id, params.imageId)),
  )
