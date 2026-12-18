import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../http'
import { callsRoute } from '../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../live')).liveCallsService(),
}

/** Ring colleagues into a live call I am in ({ userIds }) — calls.invite_members (wish 521aa770). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Adding colleagues to a call', { request, locals }, _deps.service, async (userId, s) => {
    const body = await readJson(request)
    return { call: await s.inviteMembers(userId, params.id, body.userIds) }
  })
