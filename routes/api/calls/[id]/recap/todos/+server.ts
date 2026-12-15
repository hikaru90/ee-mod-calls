import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { pageActions } from 'eigen-sdk/official'
import { CallsError } from '../../../../../../errors'
import { readJson } from '../../../../../../http'
import { taskIdOf } from '../../../../../../recap-todos'
import { callsRoute } from '../../../calls-route'

/** Overridable in tests. */
export const _deps = {
  service: async () => (await import('../../../../../../live')).liveCallsService(),
  /** Memory's memory.create_task as the person clicking (permission-checked, audited, never elevated). */
  createTask: async (userId: string, title: string) => taskIdOf(await pageActions().runAsPerson(userId, 'memory.create_task', { title })),
}

/** GET: the to-dos of the call's shared recap, read out of it on the first ask (calls.recap_todos). */
export const GET: RequestHandler = ({ locals, params }) =>
  callsRoute('Reading the to-dos of a call’s summary', locals.user, _deps.service, (userId, s) => s.recapTodos(userId, params.id))

/** POST `{ todoIds: string[] }`: each becomes my own task (calls.recap_todos_take). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  callsRoute('Taking the to-dos of a call’s summary as tasks', locals.user, _deps.service, async (userId, s) => {
    const { todoIds } = await readJson(request)
    if (!Array.isArray(todoIds) || !todoIds.every((t) => typeof t === 'string')) throw new CallsError('invalid', 'todoIds must be a list of to-do ids')
    return s.takeRecapTodos(userId, params.id, todoIds, (title) => _deps.createTask(userId, title))
  })
