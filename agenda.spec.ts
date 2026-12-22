import { describe, expect, it, vi } from 'vitest'
import { AGENDA_BY_DECISION, AGENDA_CHECK_GAP_MS, agendaSegments, nextPoint, parseAgenda, pointsToCheck, setAgenda, tickPoint } from './agenda'
import { callsAgendaPointDone } from './decision-kinds'
import { CallsError } from './errors'
import { newCall } from './state'
import { fixture } from './test-fixtures'
import { createCallsTools } from './tools'
import { agendaInput, countdown, elapsedSeconds, moveRow, overrun, stopwatch, upNext } from './ui/agenda-view'

/**
 * A call's agenda (wish round 12-10): points with planned minutes, the time
 * cut ("Next") that stores each point's start and end, ticks by people and by
 * Clef from the transcript — a person's untick always wins.
 */

const t0 = new Date('2026-12-10T10:00:00Z')
const at = (min: number) => new Date(t0.getTime() + min * 60_000)

function bare() {
  let n = 0
  const rec = newCall({ id: 'c1', roomName: 'r', contextKind: 'meeting', contextId: null, title: 'T', startedBy: 'ann', startedByParticipant: true, invitees: ['ben'], now: t0 })
  return setAgenda(rec, parseAgenda([{ title: 'Intro', plannedMinutes: 5 }, { title: 'Budget', plannedMinutes: 20 }, { title: 'Next steps' }]), () => `p${++n}`)
}

const code = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof p === 'function' ? p() : p)
  } catch (err) {
    if (err instanceof CallsError) return err.code
    throw err
  }
  throw new Error('expected a refusal')
}

describe('the agenda, pure', () => {
  it('parses points: titles trimmed, planned minutes whole and in range; refuses junk', async () => {
    expect(parseAgenda([{ title: ' Intro ', plannedMinutes: 5 }, { title: 'Q&A' }])).toEqual([
      { id: undefined, title: 'Intro', plannedMinutes: 5 },
      { id: undefined, title: 'Q&A', plannedMinutes: null },
    ])
    expect(await code(() => parseAgenda([{ title: '  ' }]))).toBe('invalid')
    expect(await code(() => parseAgenda([{ title: 'x', plannedMinutes: 2.5 }]))).toBe('invalid')
    expect(await code(() => parseAgenda('Intro'))).toBe('invalid')
    expect(await code(() => parseAgenda([{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }]))).toBe('invalid')
  })

  it('Next is the time cut: the running point ends, the next open one starts; segments keep both', () => {
    let rec = nextPoint(bare(), at(0))
    rec = nextPoint(rec, at(7))
    expect(rec.call.agenda.map((p) => [p.title, p.startedAt, p.endedAt])).toEqual([
      ['Intro', at(0).toISOString(), at(7).toISOString()],
      ['Budget', at(7).toISOString(), null],
      ['Next steps', null, null],
    ])
    expect(agendaSegments(rec.call.agenda, at(10))).toEqual([
      { pointId: 'p1', title: 'Intro', plannedMinutes: 5, startedAt: at(0).toISOString(), endedAt: at(7).toISOString(), seconds: 420, done: false },
      { pointId: 'p2', title: 'Budget', plannedMinutes: 20, startedAt: at(7).toISOString(), endedAt: null, seconds: 180, done: false },
    ])
  })

  it('Next skips points already done, can jump to a named point, and at the end just stops the clock', async () => {
    let rec = tickPoint(bare(), 'p2', true, 'ann', at(0))
    rec = nextPoint(nextPoint(rec, at(0)), at(1))
    expect(rec.call.agenda.find((p) => p.endedAt === null && p.startedAt)?.title).toBe('Next steps')
    rec = nextPoint(rec, at(2))
    expect(rec.call.agenda.every((p) => p.startedAt === null || p.endedAt !== null)).toBe(true)
    expect(await code(() => nextPoint(rec, at(3)))).toBe('conflict')
    expect(nextPoint(bare(), at(0), 'p3').call.agenda[2]!.startedAt).toBe(at(0).toISOString())
  })

  it('editing keeps a known point’s time and tick, adds new ones, refuses a point that is gone', async () => {
    const ran = tickPoint(nextPoint(bare(), at(0)), 'p1', true, 'ann', at(1))
    const edited = setAgenda(ran, [{ title: 'Wrap-up' }, { id: 'p1', title: 'Hello', plannedMinutes: 3 }], () => 'p9')
    expect(edited.call.agenda.map((p) => [p.id, p.title, p.plannedMinutes, p.startedAt !== null, p.doneAt !== null])).toEqual([
      ['p9', 'Wrap-up', null, false, false],
      ['p1', 'Hello', 3, true, true],
    ])
    expect(await code(() => setAgenda(edited, [{ id: 'p2', title: 'Budget' }], () => 'x'))).toBe('conflict')
  })

  it('a person’s untick wins: the decision model never ticks that point again', () => {
    let rec = nextPoint(bare(), at(0))
    rec = tickPoint(rec, 'p1', true, AGENDA_BY_DECISION, at(1))
    expect(rec.call.agenda[0]!.doneBy).toBe(AGENDA_BY_DECISION)
    rec = tickPoint(rec, 'p1', false, 'ben', at(2))
    expect(pointsToCheck(rec.call.agenda)).toEqual([])
    expect(tickPoint(rec, 'p1', true, AGENDA_BY_DECISION, at(3))).toBe(rec)
    expect(tickPoint(rec, 'p1', true, 'ben', at(3)).call.agenda[0]!.doneBy).toBe('ben')
  })

  it('asks Clef only about open points that started', () => {
    const rec = nextPoint(bare(), at(0))
    expect(pointsToCheck(rec.call.agenda).map((p) => p.id)).toEqual(['p1'])
  })
})

describe('calls.agenda_point_done', () => {
  it('is a closed done / not_done decision, enforced, batched over one transcript stretch, logging no words', () => {
    expect(callsAgendaPointDone.id).toBe('calls.agenda_point_done')
    expect(callsAgendaPointDone.choices).toEqual(['done', 'not_done'])
    expect(callsAgendaPointDone.status).toBe('enforced')
    const input = { callId: 'c1', pointId: 'p1', point: 'Budget', agenda: ['Intro', 'Budget'], transcript: 'Ann: Budget ist durch.' }
    expect(callsAgendaPointDone.batch!.state(input)).toContain('Ann: Budget ist durch.')
    expect(callsAgendaPointDone.batch!.question(input)).toContain('Budget')
    expect(JSON.stringify(callsAgendaPointDone.logInput!(input))).not.toContain('Budget')
  })
})

describe('the agenda in a call (service + tools)', () => {
  async function meeting() {
    const f = fixture()
    const out = await f.service.schedule(f.user('ann'), {
      userIds: ['ben'],
      timeZone: 'UTC',
      agenda: [{ title: 'Intro', plannedMinutes: 5 }, { title: 'Budget' }],
    })
    await f.service.accept('ben', out.call.id)
    return { f, id: out.call.id }
  }

  it('is set when scheduling and reaches everyone in the call with the call', async () => {
    const { f, id } = await meeting()
    const call = await f.service.get('ben', id)
    expect(call.agenda.map((p) => [p.title, p.plannedMinutes, p.startedAt])).toEqual([
      ['Intro', 5, null],
      ['Budget', null, null],
    ])
  })

  it('Next by anyone in the call, a tick by name, and the read tool returns the segments', async () => {
    const { f, id } = await meeting()
    await f.service.agendaNext('ben', id)
    f.clock.tick(4 * 60_000)
    await f.service.agendaNext('ann', id)
    const ticked = await f.service.agendaTick('ann', id, (await f.service.get('ann', id)).agenda[0]!.id, true)
    expect(ticked.agenda[0]).toMatchObject({ doneByName: 'Ann Example', doneByTranscript: false })
    const tools = createCallsTools({ service: async () => f.service, createTask: async () => { throw new Error('spec: no task expected') } })
    const read = tools.find((t) => t.name === 'calls.agenda_read')!
    const out = (await read.handler({ principal: { kind: 'human', id: 'ben' } } as never, { call_id: id })) as { segments: { title: string; seconds: number }[] }
    expect(out.segments.map((s) => [s.title, s.seconds])).toEqual([
      ['Intro', 240],
      ['Budget', 0],
    ])
    expect(await code(f.service.agendaNext('cat', id))).toBe('not_found')
  })

  it('Clef ticks a point from the transcript (once per gap); an untick by a person stays', async () => {
    const { f, id } = await meeting()
    await f.service.agendaNext('ann', id)
    f.clock.tick(60_000)
    f.agenda.done.add('Intro')
    f.speech.next('Gut, die Vorstellung haben wir durch.')
    await f.service.transcribeChunk('ann', id, { bytes: new Uint8Array(3).fill(7), format: 'webm', durationMs: 30_000 })
    await vi.waitFor(async () => expect((await f.service.get('ann', id)).agenda[0]!.doneByTranscript).toBe(true))
    expect(f.agenda.asked[0]!.map((i) => i.point)).toEqual(['Intro'])
    expect(f.agenda.asked[0]![0]!.transcript).toContain('Ann Example: Gut, die Vorstellung haben wir durch.')

    await f.service.agendaTick('ben', id, (await f.service.get('ben', id)).agenda[0]!.id, false)
    f.clock.tick(AGENDA_CHECK_GAP_MS)
    f.speech.next('Noch einmal: Vorstellung erledigt.')
    await f.service.transcribeChunk('ann', id, { bytes: new Uint8Array(3).fill(7), format: 'webm', durationMs: 30_000 })
    await new Promise((r) => setTimeout(r, 10))
    expect((await f.service.get('ann', id)).agenda[0]!.doneAt).toBeNull()
    expect(f.agenda.asked).toHaveLength(1)
  })
})

describe('the overlay’s view state', () => {
  const point = (o: Partial<{ startedAt: string | null; endedAt: string | null; plannedMinutes: number | null; doneAt: string | null }>) => ({
    id: 'x',
    title: 'X',
    plannedMinutes: null,
    startedAt: null,
    endedAt: null,
    doneAt: null,
    doneByName: null,
    doneByTranscript: false,
    ...o,
  })

  it('the stopwatch counts against the plan and shows an overrun', () => {
    const p = point({ startedAt: t0.toISOString(), plannedMinutes: 5 })
    expect(stopwatch(elapsedSeconds(p, at(4).getTime()))).toBe('4:00')
    expect(overrun(p, at(4).getTime())).toBe(false)
    expect(overrun(p, at(6).getTime())).toBe(true)
    expect(stopwatch(3725)).toBe('1:02:05')
  })

  it('up next is the first open point after the running one', () => {
    const agenda = [point({ startedAt: t0.toISOString() }), { ...point({ doneAt: t0.toISOString() }), id: 'y' }, { ...point({}), id: 'z' }]
    expect(upNext(agenda)?.id).toBe('z')
  })

  it('the editor rows become the server’s input: blank rows dropped, minutes or no plan; reordering', () => {
    const rows = [
      { key: 'a', id: 'p1', title: ' Intro ', minutes: '5' },
      { key: 'b', title: '', minutes: '3' },
      { key: 'c', title: 'Q&A', minutes: '' },
    ]
    expect(agendaInput(rows)).toEqual([
      { id: 'p1', title: 'Intro', plannedMinutes: 5 },
      { title: 'Q&A', plannedMinutes: null },
    ])
    expect(moveRow(rows, 2, -1).map((r) => r.key)).toEqual(['a', 'c', 'b'])
    expect(moveRow(rows, 0, -1).map((r) => r.key)).toEqual(['a', 'b', 'c'])
  })
})

describe('the agenda clock ticks down for everyone (wish 12-16)', () => {
  const point = (plannedMinutes: number | null) =>
    ({ id: 'p', title: 'T', plannedMinutes, startedAt: '2026-12-16T10:00:00.000Z', endedAt: null, doneAt: null }) as never
  const t = (s: number) => Date.parse('2026-12-16T10:00:00.000Z') + s * 1000
  it('counts the planned time down, then shows the time over', () => {
    expect(countdown(point(5), t(60))).toBe('4:00')
    expect(countdown(point(5), t(300))).toBe('0:00')
    expect(countdown(point(5), t(330))).toBe('+0:30')
  })
  it('counts up without a plan', () => {
    expect(countdown(point(null), t(90))).toBe('1:30')
  })
})
