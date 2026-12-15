import { z } from 'zod'

/**
 * "Take over the to-dos" of a call's shared recap (owner, 2026-12-15: "Todos übernehmen"). The recap
 * is prose; its to-dos are read out of it once (the model writes them as a list, ./brain.ts
 * recapTodoMessages) and kept with the call, so everyone who reads the recap sees the same list and
 * which of them someone already made a task of. A person ticks the ones they take; each becomes their
 * own task through Memory's task tool (memory.create_task, as them). Nothing becomes a task by itself.
 * A rewritten recap has its to-dos read again (the old list goes; tasks made from it stay in Memory).
 */

export const MAX_RECAP_TODOS = 15
export const MAX_RECAP_TODO_CHARS = 200

export type RecapTodo = {
  id: string
  callId: string
  text: string
  /** Who made a task of it; null: nobody yet. */
  takenBy: string | null
  /** The task it became (Memory's id), once made. */
  taskId: string | null
}

/** One to-do as a person reads it: whether it is still free, theirs, or someone else's task. */
export type RecapTodoDto = {
  id: string
  text: string
  taken: 'me' | 'other' | null
  /** My task's id when `taken` is 'me'. */
  taskId: string | null
}

export function recapTodoDto(t: RecapTodo, userId: string): RecapTodoDto {
  const mine = t.takenBy === userId
  return { id: t.id, text: t.text, taken: t.takenBy === null ? null : mine ? 'me' : 'other', taskId: mine ? t.taskId : null }
}

export type RecapTodoStore = {
  /** The to-dos read from exactly this recap text, in order; null: not read from it yet (none, or from an older recap). */
  list(callId: string, recap: string): Promise<RecapTodo[] | null>
  /**
   * Keeps the to-dos read from `recap` in place of an older recap's. False when they were kept already
   * (another request read them first) or the recap is no longer this text: the caller reads again.
   */
  save(callId: string, recap: string, todos: { id: string; text: string }[]): Promise<boolean>
  /** Claims a free to-do of the call for `userId`; null when it is taken already or not the call's. */
  take(callId: string, todoId: string, userId: string, at: Date): Promise<RecapTodo | null>
  /** Gives a claim back (making the task failed). */
  release(todoId: string, userId: string): Promise<void>
  setTask(todoId: string, taskId: string): Promise<void>
}

/** The store for specs (in memory). */
export class MemoryRecapTodoStore implements RecapTodoStore {
  /** callId → the recap text the to-dos were read from, and the to-dos. */
  readonly lists = new Map<string, { recap: string; todos: RecapTodo[] }>()

  /** `currentRecap`: the call's recap as the recap store keeps it now (the fixture: MemoryBrainAnswerStore). */
  constructor(private readonly currentRecap: (callId: string) => string | undefined) {}

  async list(callId: string, recap: string): Promise<RecapTodo[] | null> {
    const l = this.lists.get(callId)
    return l && l.recap === recap ? structuredClone(l.todos) : null
  }

  async save(callId: string, recap: string, todos: { id: string; text: string }[]): Promise<boolean> {
    if (this.lists.get(callId)?.recap === recap) return false
    if (this.currentRecap(callId) !== recap) return false
    this.lists.set(callId, { recap, todos: todos.map((t) => ({ ...t, callId, takenBy: null, taskId: null })) })
    return true
  }

  private find(todoId: string): RecapTodo | undefined {
    for (const l of this.lists.values()) {
      const t = l.todos.find((x) => x.id === todoId)
      if (t) return t
    }
    return undefined
  }

  async take(callId: string, todoId: string, userId: string): Promise<RecapTodo | null> {
    const t = this.find(todoId)
    if (!t || t.callId !== callId || t.takenBy !== null) return null
    t.takenBy = userId
    return structuredClone(t)
  }

  async release(todoId: string, userId: string): Promise<void> {
    const t = this.find(todoId)
    if (t && t.takenBy === userId && t.taskId === null) t.takenBy = null
  }

  async setTask(todoId: string, taskId: string): Promise<void> {
    const t = this.find(todoId)
    if (!t) throw new Error(`calls: recap to-do ${todoId} is gone`)
    t.taskId = taskId
  }
}

const createdTask = z.object({ task: z.object({ id: z.string().min(1) }) })

/** The task id out of memory.create_task's answer (`{ task: { id } }`); any other shape fails loud. */
export function taskIdOf(out: unknown): { taskId: string } {
  const parsed = createdTask.safeParse(out)
  if (!parsed.success) throw new Error('calls: memory.create_task answered without a task id')
  return { taskId: parsed.data.task.id }
}
