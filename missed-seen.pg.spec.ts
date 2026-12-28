import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dbMissedSeenStore } from './missed-seen'
import type { CallsDb } from './schema'

/** The seen mark against real Postgres (module migration 0005). Needs DATABASE_URL; skipped without it. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('dbMissedSeenStore (Postgres)', () => {
  let sql: postgres.Sql
  const me = `pg-${randomUUID()}`
  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
  })
  afterAll(async () => {
    await sql`delete from "call_missed_seen" where user_id = ${me}`
    await sql.end()
  })

  it('keeps one time per person that only moves forward', async () => {
    const store = dbMissedSeenStore(drizzle(sql) as unknown as CallsDb)
    expect(await store.get(me)).toBeNull()
    await store.set(me, new Date('2026-12-28T10:00:00Z'))
    await store.set(me, new Date('2026-12-28T09:00:00Z'))
    expect(await store.get(me)).toEqual(new Date('2026-12-28T10:00:00Z'))
    await store.set(me, new Date('2026-12-28T11:00:00Z'))
    expect(await store.get(me)).toEqual(new Date('2026-12-28T11:00:00Z'))
  })
})
