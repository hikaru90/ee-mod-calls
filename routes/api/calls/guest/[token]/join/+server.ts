import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { guestRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/**
 * Public (no session; the link token is the proof): a guest joins with a
 * display name ({ name }) and gets a LiveKit token for this one room with
 * guest grants — only inside the link's window.
 */
export const POST: RequestHandler = ({ params, request, locals }) =>
  guestRoute('A guest joining a call from their link', { request, locals }, _deps.service, async (s) =>
    s.guestJoin(params.token, (await readJson(request)).name),
  )
