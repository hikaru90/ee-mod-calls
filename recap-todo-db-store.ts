import type { CallsDb } from './schema'
import type { RecapTodo, RecapTodoStore } from './recap-todos'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { callRecaps, callRecapTodos } from './schema'

/**
 * A recap's to-dos in Postgres (call_recap_todo, module migration 0002). call_recap.todos_read_at
 * marks the recap they were read from: a rewritten recap clears it (brain-db-store saveCallRecap), so
 * the list is read again. Saving claims that mark in the same transaction, only while the recap is
 * still the text they were read from: two people opening the list at once keep one list.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const columns = {
  id: callRecapTodos.id,
  callId: callRecapTodos.callId,
  text: callRecapTodos.text,
  takenBy: callRecapTodos.takenBy,
  taskId: callRecapTodos.taskId,
}

export function dbRecapTodoStore(db: CallsDb): RecapTodoStore {
  return {
    async list(callId, recap) {
      const [kept] = await db
        .select({ recap: callRecaps.recap, readAt: callRecaps.todosReadAt })
        .from(callRecaps)
        .where(eq(callRecaps.callId, callId))
        .limit(1)
      if (!kept || kept.readAt === null || kept.recap !== recap) return null
      return (await db
        .select(columns)
        .from(callRecapTodos)
        .where(eq(callRecapTodos.callId, callId))
        .orderBy(asc(callRecapTodos.position))) as RecapTodo[]
    },
    async save(callId, recap, todos) {
      return db.transaction(async (tx) => {
        const marked = await tx
          .update(callRecaps)
          .set({ todosReadAt: new Date() })
          .where(and(eq(callRecaps.callId, callId), eq(callRecaps.recap, recap), isNull(callRecaps.todosReadAt)))
          .returning({ callId: callRecaps.callId })
        if (marked.length === 0) return false
        await tx.delete(callRecapTodos).where(eq(callRecapTodos.callId, callId))
        if (todos.length > 0) {
          await tx.insert(callRecapTodos).values(todos.map((t, position) => ({ id: t.id, callId, position, text: t.text })))
        }
        return true
      })
    },
    async take(callId, todoId, userId, at) {
      if (!UUID.test(todoId)) return null
      const [row] = await db
        .update(callRecapTodos)
        .set({ takenBy: userId, takenAt: at })
        .where(and(eq(callRecapTodos.id, todoId), eq(callRecapTodos.callId, callId), isNull(callRecapTodos.takenBy)))
        .returning(columns)
      return (row as RecapTodo | undefined) ?? null
    },
    async release(todoId, userId) {
      await db
        .update(callRecapTodos)
        .set({ takenBy: null, takenAt: null })
        .where(and(eq(callRecapTodos.id, todoId), eq(callRecapTodos.takenBy, userId), isNull(callRecapTodos.taskId)))
    },
    async setTask(todoId, taskId) {
      const done = await db.update(callRecapTodos).set({ taskId }).where(eq(callRecapTodos.id, todoId)).returning({ id: callRecapTodos.id })
      if (done.length === 0) throw new Error(`calls: recap to-do ${todoId} is gone`)
    },
  }
}
