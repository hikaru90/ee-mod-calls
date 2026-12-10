import type { CallRecord } from './store'
import { CallsError } from './errors'

/**
 * A call's agenda (wish round 12-10: itinerary + stopwatch + ticks from the
 * transcript, one feature). Ordered points, each a title and optional planned
 * minutes. Anyone in the call starts the next point — the "time cut": the
 * running point ends there and the next one starts, so every point that ran
 * keeps its own start and end (the segments the recap and the agent read).
 * A point is ticked done by a person, or by Jev reading the transcript
 * (calls.agenda_point_done); a person can always untick.
 *
 * Stored with the call (call.agenda, jsonb, drizzle/0269_call_agenda.sql):
 * it is written by the same row-locked mutate as every other call change and
 * so reaches everyone in the call over the calls stream (call.state frames).
 * Times are ISO strings (jsonb has no timestamp type).
 */

export type AgendaPoint = {
  id: string
  title: string
  /** Planned minutes; null: no plan, the stopwatch only counts up. */
  plannedMinutes: number | null
  /** When it was started (the time cut into it); null: not yet. */
  startedAt: string | null
  /** When the next point (or "end of agenda") cut it off; null while running or not yet started. */
  endedAt: string | null
  /** Ticked done at; null: open. */
  doneAt: string | null
  /** Who ticked it: a participant id, or AGENDA_BY_DECISION when Jev did from the transcript. */
  doneBy: string | null
  /** A person unticked it: the transcript never ticks it again (a person's word wins). */
  reopenedAt: string | null
}

/** doneBy when the decision model ticked the point from the transcript. */
export const AGENDA_BY_DECISION = 'decision:calls.agenda_point_done'

export const MAX_AGENDA_POINTS = 30
export const MAX_AGENDA_TITLE = 200
export const MAX_PLANNED_MINUTES = 600

/** One point as typed (dialog, tool): an id keeps an existing point's timing. */
export type AgendaPointInput = { id?: string; title: string; plannedMinutes?: number | null }

function parsePoint(raw: unknown): AgendaPointInput {
  if (typeof raw !== 'object' || raw === null) throw new CallsError('invalid', 'an agenda point is { title, planned_minutes? }')
  const r = raw as Record<string, unknown>
  if (typeof r.title !== 'string') throw new CallsError('invalid', 'an agenda point needs a title')
  const title = r.title.trim()
  if (title === '') throw new CallsError('invalid', 'an agenda point needs a title')
  if (title.length > MAX_AGENDA_TITLE) throw new CallsError('invalid', `an agenda point's title is at most ${MAX_AGENDA_TITLE} characters`)
  const planned = r.plannedMinutes ?? null
  if (planned !== null && (typeof planned !== 'number' || !Number.isInteger(planned) || planned < 1 || planned > MAX_PLANNED_MINUTES)) {
    throw new CallsError('invalid', `planned minutes are a whole number from 1 to ${MAX_PLANNED_MINUTES}`)
  }
  if (r.id !== undefined && typeof r.id !== 'string') throw new CallsError('invalid', 'an agenda point id is text')
  return { id: r.id as string | undefined, title, plannedMinutes: planned as number | null }
}

/** A typed agenda: 0–MAX_AGENDA_POINTS points, each checked. */
export function parseAgenda(raw: unknown): AgendaPointInput[] {
  if (!Array.isArray(raw)) throw new CallsError('invalid', 'the agenda is a list of points')
  if (raw.length > MAX_AGENDA_POINTS) throw new CallsError('invalid', `an agenda has at most ${MAX_AGENDA_POINTS} points`)
  const points = raw.map(parsePoint)
  const ids = points.flatMap((p) => (p.id ? [p.id] : []))
  if (new Set(ids).size !== ids.length) throw new CallsError('invalid', 'an agenda point appears twice')
  return points
}

/**
 * The whole agenda replaced in this order (add, rename, reorder, remove in one):
 * a point with a known id keeps its timing and tick; an unknown id is refused
 * (it was removed meanwhile, or never was); a point without id is new.
 */
export function setAgenda(rec: CallRecord, points: readonly AgendaPointInput[], newId: () => string): CallRecord {
  const known = new Map(rec.call.agenda.map((p) => [p.id, p]))
  const agenda = points.map((p): AgendaPoint => {
    if (p.id === undefined) return { id: newId(), title: p.title, plannedMinutes: p.plannedMinutes ?? null, startedAt: null, endedAt: null, doneAt: null, doneBy: null, reopenedAt: null }
    const was = known.get(p.id)
    if (!was) throw new CallsError('conflict', 'that agenda point is no longer on the agenda')
    return { ...was, title: p.title, plannedMinutes: p.plannedMinutes ?? null }
  })
  return { ...rec, call: { ...rec.call, agenda } }
}

/** The running point: started, not cut off yet. */
export const runningPoint = (agenda: readonly AgendaPoint[]) => agenda.find((p) => p.startedAt !== null && p.endedAt === null) ?? null

/**
 * The time cut: the running point ends at `at` and the next point starts —
 * `pointId` when given (any point not running), else the first one after the
 * running point (in order) that never ran and is not done. With none left the
 * running point just ends. A point picked again that ran before restarts (its
 * stopwatch from the new cut; the earlier stretch is not kept).
 */
export function nextPoint(rec: CallRecord, at: Date, pointId?: string): CallRecord {
  const agenda = rec.call.agenda
  if (agenda.length === 0) throw new CallsError('conflict', 'this call has no agenda')
  const t = at.toISOString()
  const running = runningPoint(agenda)
  let next: AgendaPoint | undefined
  if (pointId !== undefined) {
    next = agenda.find((p) => p.id === pointId)
    if (!next) throw new CallsError('not_found', 'that agenda point is not on the agenda')
    if (next === running) return rec
  } else {
    const from = running ? agenda.indexOf(running) + 1 : 0
    next = agenda.slice(from).find((p) => p.startedAt === null && p.doneAt === null)
    if (!next && !running) throw new CallsError('conflict', 'every agenda point has run')
  }
  const out = agenda.map((p) => {
    if (p === running) return { ...p, endedAt: t }
    if (p === next) return { ...p, startedAt: t, endedAt: null }
    return p
  })
  return { ...rec, call: { ...rec.call, agenda: out } }
}

/**
 * Tick a point done (by a person, or the decision model: by = AGENDA_BY_DECISION)
 * or untick it (a person: the transcript leaves it open from then on). The
 * decision model never ticks a point a person reopened.
 */
export function tickPoint(rec: CallRecord, pointId: string, done: boolean, by: string, at: Date): CallRecord {
  const point = rec.call.agenda.find((p) => p.id === pointId)
  if (!point) throw new CallsError('not_found', 'that agenda point is not on the agenda')
  if (done === (point.doneAt !== null)) return rec
  if (by === AGENDA_BY_DECISION && (!done || point.reopenedAt !== null)) return rec
  const t = at.toISOString()
  const agenda = rec.call.agenda.map((p) =>
    p.id === pointId ? { ...p, doneAt: done ? t : null, doneBy: done ? by : null, reopenedAt: done ? p.reopenedAt : t } : p,
  )
  return { ...rec, call: { ...rec.call, agenda } }
}

/** One stretch of the call spent on a point (the read tool, the recap). */
export type AgendaSegment = {
  pointId: string
  title: string
  plannedMinutes: number | null
  startedAt: string
  /** null: still running. */
  endedAt: string | null
  /** Whole seconds spent (up to `now` while running). */
  seconds: number
  done: boolean
}

/** The points that ran, in the order they started. */
export function agendaSegments(agenda: readonly AgendaPoint[], now: Date): AgendaSegment[] {
  return agenda
    .filter((p) => p.startedAt !== null)
    .sort((a, b) => a.startedAt!.localeCompare(b.startedAt!))
    .map((p) => ({
      pointId: p.id,
      title: p.title,
      plannedMinutes: p.plannedMinutes,
      startedAt: p.startedAt!,
      endedAt: p.endedAt,
      seconds: Math.max(0, Math.round(((p.endedAt ? Date.parse(p.endedAt) : now.getTime()) - Date.parse(p.startedAt!)) / 1000)),
      done: p.doneAt !== null,
    }))
}

/**
 * The points Jev is asked about after new speech: open (not ticked) and
 * already started — what is being talked about now, or was and stayed open —
 * and never reopened by a person.
 * A point not reached yet is not asked about (nothing to settle yet).
 */
export const pointsToCheck = (agenda: readonly AgendaPoint[]) => agenda.filter((p) => p.doneAt === null && p.startedAt !== null && p.reopenedAt === null)

/** The shortest gap between two transcript checks of one call. */
export const AGENDA_CHECK_GAP_MS = 45_000
/** How much of the transcript (the latest characters since the point started) one check reads. */
export const AGENDA_CHECK_CHARS = 4000
