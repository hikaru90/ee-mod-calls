import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { chatImageUploadOf } from '../../../../../../../http'
import { guestRoute } from '../../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../../live')).liveCallsService(),
}

/** Public: the guest pastes an image (multipart `file`) — only while they are in the room. */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute("Pasting an image in a call's chat from a guest link", { request, locals }, _deps.service, async (s) => ({
    message: await s.guestPostChatImage(params.token, await chatImageUploadOf(request)),
  }))
