import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { guestRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** Public: the guest's hang-up button (keepalive on tab close). The meeting stays open for the others. */
export const POST: RequestHandler = ({ params, locals, request }) =>
  guestRoute('A guest leaving a call', { request, locals }, _deps.service, async (s) => ({
    call: await s.guestLeave(params.token),
  }))
