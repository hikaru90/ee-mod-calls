import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { chatImageUploadOf } from '../../../../../../http'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST multipart `file`: I paste an image in the chat of the live call I am in (calls.chat_post_image). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute(
    'Pasting an image in the chat of a call',
    { request, locals },
    _deps.service,
    async (userId, s) => ({
      message: await s.postChatImage(userId, params.id, await chatImageUploadOf(request)),
    }),
  )
