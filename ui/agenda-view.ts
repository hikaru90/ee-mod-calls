import type { AgendaPointInput, CallDto } from '../published/client'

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

/** One row of the agenda editor: the minutes as typed. */
export type AgendaRow = { key: string; id?: string; title: string; minutes: string }

let rowKey = 0
export const newRow = (): AgendaRow => ({ key: `new-${++rowKey}`, title: '', minutes: '' })

export const rowsOf = (agenda: readonly Point[]): AgendaRow[] =>
  agenda.map((p) => ({ key: p.id, id: p.id, title: p.title, minutes: p.plannedMinutes === null ? '' : String(p.plannedMinutes) }))

/** The rows as the server takes them: empty titles left out; minutes a whole number ≥ 1, else no plan. */
export function agendaInput(rows: readonly AgendaRow[]): AgendaPointInput[] {
  return rows
    .filter((r) => r.title.trim() !== '')
    .map((r) => {
      const n = Number(r.minutes.trim())
      const planned = r.minutes.trim() !== '' && Number.isInteger(n) && n >= 1 ? n : null
      return { ...(r.id ? { id: r.id } : {}), title: r.title.trim(), plannedMinutes: planned }
    })
}

/** Move a row up (-1) or down (+1); out of range: unchanged. */
export function moveRow(rows: readonly AgendaRow[], index: number, by: -1 | 1): AgendaRow[] {
  const to = index + by
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return [...rows]
  const out = [...rows]
  ;[out[index], out[to]] = [out[to]!, out[index]!]
  return out
}
