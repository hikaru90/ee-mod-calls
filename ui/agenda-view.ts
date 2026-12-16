import type { CallDto } from '../published/client'

/**
 * The agenda overlay's view state (wish round 12-10), pure: which point runs,
 * its stopwatch against the plan, what the Next button starts, and the
 * editor's rows turned into what the server takes.
 */

type Point = CallDto['agenda'][number]

/** The running point: started and not cut off yet. */
export const runningOf = (agenda: readonly Point[]) => agenda.find((p) => p.startedAt !== null && p.endedAt === null) ?? null

/** Whole seconds the point has run (to `nowMs` while running). */
export function elapsedSeconds(p: Point, nowMs: number): number {
  if (!p.startedAt) return 0
  const end = p.endedAt ? Date.parse(p.endedAt) : nowMs
  return Math.max(0, Math.floor((end - Date.parse(p.startedAt)) / 1000))
}

/** Over its planned minutes (never without a plan). */
export const overrun = (p: Point, nowMs: number) => p.plannedMinutes !== null && elapsedSeconds(p, nowMs) > p.plannedMinutes * 60

/**
 * What the running point's clock shows (wish 12-16: it ticks down for
 * everyone). With a plan: the time left, counting down to 0:00, then the
 * time over as "+m:ss". Without a plan: the time it has run. Everyone in the
 * call computes it from the same server startedAt, so all see the same clock.
 */
export function countdown(p: Point, nowMs: number): string {
  const ran = elapsedSeconds(p, nowMs)
  if (p.plannedMinutes === null) return stopwatch(ran)
  const left = p.plannedMinutes * 60 - ran
  return left >= 0 ? stopwatch(left) : `+${stopwatch(-left)}`
}

/** m:ss, or h:mm:ss from an hour on. */
export function stopwatch(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

/** The point Next starts: the first after the running one that never ran and is open (the server's rule, agenda.ts nextPoint). */
export function upNext(agenda: readonly Point[]): Point | null {
  const running = runningOf(agenda)
  const from = running ? agenda.indexOf(running) + 1 : 0
  return agenda.slice(from).find((p) => p.startedAt === null && p.doneAt === null) ?? null
}

// The editor's rows live with the shared agenda field (the SDK UI kit's AgendaField): Calendar's event dialog uses it too.
export { agendaInput, moveRow, newRow, rowsOf, type AgendaRow } from 'eigen-sdk/official/ui'
