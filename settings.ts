import type { CallsDb } from './schema'
import { eq } from 'drizzle-orm'
import { callSettings } from './schema'

/**
 * The company's call settings (wish 94e80c70), set by an admin (calls.settings_set) and read by
 * everyone's call (the join token carries them). noiseSuppression: the browser's noise suppression
 * on everyone's microphone; off, only echo cancellation and auto gain run (never echo cancellation
 * off: that is what makes the other side hear themselves).
 */
export type CallSettings = { noiseSuppression: boolean }
export const DEFAULT_CALL_SETTINGS: CallSettings = { noiseSuppression: true }

export type CallSettingsStore = {
  get(): Promise<CallSettings>
  setNoiseSuppression(on: boolean, by: string): Promise<CallSettings>
}

const NOISE_KEY = 'noise_suppression'

/** Postgres (call_setting, module migration 0003). A stored value that is not a boolean is a broken row: thrown. */
export function dbCallSettingsStore(db: CallsDb): CallSettingsStore {
  const read = async (): Promise<CallSettings> => {
    const [row] = await db.select({ value: callSettings.value }).from(callSettings).where(eq(callSettings.key, NOISE_KEY)).limit(1)
    if (!row) return { ...DEFAULT_CALL_SETTINGS }
    if (typeof row.value !== 'boolean') throw new Error(`calls: call_setting ${NOISE_KEY} is not a boolean`)
    return { noiseSuppression: row.value }
  }
  return {
    get: read,
    async setNoiseSuppression(on, by) {
      await db
        .insert(callSettings)
        .values({ key: NOISE_KEY, value: on, updatedBy: by })
        .onConflictDoUpdate({ target: callSettings.key, set: { value: on, updatedBy: by, updatedAt: new Date() } })
      return read()
    },
  }
}

/** In memory (tests). */
export function memoryCallSettingsStore(initial: CallSettings = DEFAULT_CALL_SETTINGS): CallSettingsStore & { changedBy: string[] } {
  let current = { ...initial }
  const changedBy: string[] = []
  return {
    changedBy,
    async get() {
      return { ...current }
    },
    async setNoiseSuppression(on, by) {
      current = { ...current, noiseSuppression: on }
      changedBy.push(by)
      return { ...current }
    },
  }
}
