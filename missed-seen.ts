import type { CallsDb } from './schema'
import { eq, sql } from 'drizzle-orm'
import { callMissedSeen } from './schema'

/** When each person last looked at their missed calls (wish 59c52197): one time per person, it only moves forward. */
export type MissedSeenStore = {
  get(userId: string): Promise<Date | null>
  set(userId: string, at: Date): Promise<void>
}

/** Postgres (call_missed_seen, module migration 0005). */
export const dbMissedSeenStore = (db: CallsDb): MissedSeenStore => ({
  async get(userId) {
    const [row] = await db.select({ at: callMissedSeen.seenAt }).from(callMissedSeen).where(eq(callMissedSeen.userId, userId)).limit(1)
    return row?.at ?? null
  },
  async set(userId, at) {
    await db
      .insert(callMissedSeen)
      .values({ userId, seenAt: at })
      .onConflictDoUpdate({ target: callMissedSeen.userId, set: { seenAt: sql`greatest(${callMissedSeen.seenAt}, excluded.seen_at)` } })
  },
})

/** In memory (tests). */
export function memoryMissedSeenStore(): MissedSeenStore {
  const seen = new Map<string, Date>()
  return {
    get: async (userId) => seen.get(userId) ?? null,
    async set(userId, at) {
      const before = seen.get(userId)
      if (!before || before < at) seen.set(userId, at)
    },
  }
}
