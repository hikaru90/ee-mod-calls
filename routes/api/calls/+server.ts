import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson, startInputOf } from '../../../http'
import { callsRoute } from './calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../live')).liveCallsService(),
}

/** The signed-in person's calls, newest first. */
export const GET: RequestHandler = ({ locals, request }) =>
  callsRoute('Listing my calls', { request, locals }, _deps.service, async (userId, s) => ({
    calls: await s.list({ kind: 'user', userId }),
  }))

/** Start a call: { contextKind: 'dm'|'channel', contextId } or { contextKind: 'meeting', userIds, title? }. */
export const POST: RequestHandler = ({ locals, request }) =>
  callsRoute('Starting a call', { request, locals }, _deps.service, async (userId, s) => ({
    call: await s.start({ kind: 'user', userId }, startInputOf(await readJson(request))),
  }))
