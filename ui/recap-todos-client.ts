import { CallRequestError, problemFromResponse } from '../published/client'
import type { RecapTodoDto } from '../recap-todos'

/**
 * The browser's side of "To-dos übernehmen" (GET/POST /api/calls/[id]/recap/todos — the tools
 * calls.recap_todos and calls.recap_todos_take). A refused request throws CallRequestError with the
 * problem the server's error code decides, as the rest of the calls client.
 */
export type RecapTodosResult = {
  callId: string
  todos: RecapTodoDto[]
}

export type TakeRecapTodosResult = RecapTodosResult & {
  taken: { todoId: string; taskId: string }[]
  alreadyTaken: string[]
}

export type RecapTodosClient = {
  /** The recap's to-dos (read out of it on the first ask). */
  list(callId: string): Promise<RecapTodosResult>
  /** Each picked to-do becomes my own task. */
  take(callId: string, todoIds: string[]): Promise<TakeRecapTodosResult>
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } })
  } catch (err) {
    throw new CallRequestError({
      kind: 'failed',
      message: `could not reach the server (${err instanceof Error ? err.message : String(err)})`,
      agent: null,
    })
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new CallRequestError(problemFromResponse(res.status, body))
  return body as T
}

const todosAt = (callId: string) => `/api/calls/${encodeURIComponent(callId)}/recap/todos`

export function recapTodosClient(): RecapTodosClient {
  return {
    list: (callId) => request<RecapTodosResult>(todosAt(callId)),
    take: (callId, todoIds) =>
      request<TakeRecapTodosResult>(todosAt(callId), { method: 'POST', body: JSON.stringify({ todoIds }) }),
  }
}
