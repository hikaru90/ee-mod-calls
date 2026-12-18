import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../http'
import { callsRoute } from '../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../live')).liveCallsService(),
}

/** The company's call settings — calls.settings_get. */
export const GET: RequestHandler = ({ locals, request }) =>
  callsRoute("Reading the company's call settings", { request, locals }, _deps.service, (userId, s) => s.settings(userId))

/** An admin switches noise suppression for everyone ({ noiseSuppression }) — calls.settings_set (wish 94e80c70). */
export const PUT: RequestHandler = ({ locals, request }) =>
  callsRoute("Changing the company's call settings", { request, locals }, _deps.service, async (userId, s) => {
    const body = await readJson(request)
    return s.setNoiseSuppression(userId, body.noiseSuppression)
  })
