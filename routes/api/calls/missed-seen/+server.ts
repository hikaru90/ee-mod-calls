import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { callsRoute } from '../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../live')).liveCallsService(),
}

/** I looked at my missed calls: the sidebar stops counting them — calls.mark_missed_seen (wish 59c52197). */
export const POST: RequestHandler = ({ locals, request }) =>
  callsRoute('Marking missed calls as seen', { request, locals }, _deps.service, (userId, s) => s.markMissedSeen(userId))
