import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { readJson } from '../../../../../../http'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
}

/** POST `{ question }`: ask the listening Company Brain; the answer is mine alone (run as me) until I share it. */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute(
    'Asking the Company Brain in a call',
    { request, locals },
    _deps.service,
    async (userId, s) => {
      const { question } = await readJson(request)
      return { answer: await s.askBrain(userId, params.id, question) }
    },
  )
