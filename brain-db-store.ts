import type { BrainAnswer, BrainAnswerStore } from './brain'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { callBrainAnswers, callRecaps } from './schema'
import type { CallsDb } from './schema'

/**
 * The Company Brain's answers in Postgres (call_brain_answer, migration 0159).
 * Private to their asker — the calls service reads them for that person only;
 * sharing one marks it shared inside the call's locked mutation (db-store.ts).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function dbBrainAnswerStore(db: CallsDb): BrainAnswerStore {
  return {
    async add(answer) {
      await db.insert(callBrainAnswers).values({ ...answer, sharedAt: null })
    },
    async get(id) {
      // Not an id of ours at all (the column is a uuid): no such answer, rather than a type error from Postgres.
      if (!UUID.test(id)) return null
      const [row] = await db.select().from(callBrainAnswers).where(eq(callBrainAnswers.id, id)).limit(1)
      return (row as BrainAnswer | undefined) ?? null
    },
    async listMine(callId, userId) {
      return (await db
        .select()
        .from(callBrainAnswers)
        .where(and(eq(callBrainAnswers.callId, callId), eq(callBrainAnswers.askedBy, userId)))
        .orderBy(asc(callBrainAnswers.askedAt), asc(callBrainAnswers.id))) as BrainAnswer[]
    },
    async saveCallRecap(callId, writtenBy, recap, at) {
      await db
        .insert(callRecaps)
        .values({ callId, writtenBy, recap, createdAt: at })
        // A rewritten recap has its to-dos read again (recap-todo-db-store.ts).
        .onConflictDoUpdate({ target: callRecaps.callId, set: { recap, writtenBy, createdAt: at, todosReadAt: null } })
    },
    async callRecaps(callIds) {
      if (callIds.length === 0) return new Map()
      const rows = await db
        .select({ callId: callRecaps.callId, recap: callRecaps.recap })
        .from(callRecaps)
        .where(inArray(callRecaps.callId, callIds))
      return new Map(rows.map((r) => [r.callId, r.recap]))
    },
  }
}
