import type { DecisionKindSpecFull } from 'eigen-sdk/official'

/**
 * Calls' decision kinds (plan/phase-company-brain.md §5). `calls.agenda_point_done`
 * (wish round 12-10): while a call is transcribed, is an agenda point done
 * according to what was said since it started? A closed set (done / not done),
 * so Clef's — never a keyword rule. Enforced: Clef's "done" ticks the point; a
 * person in the call can always untick it (a person's tick wins, it is never
 * asked again for that stretch). Asked in a batch: one transcript stretch, one
 * question per open point (agenda.ts pointsToCheck).
 *
 * The log keeps the call and the point's id, never what was said or the title.
 *
 * A plain spec (contracts/sdk/official/decisions.ts): the core's catalog (modules/decision-kinds.ts)
 * makes it a kind; the module asks through decisionsOf(ctx).pickMany.
 */

export type AgendaPointDoneInput = {
  callId: string
  pointId: string
  /** The point's title. */
  point: string
  /** The call's whole agenda, in order (titles): the point's neighbours give it meaning. */
  agenda: string[]
  /** What was said and written since the point started (speaker: text), latest part. */
  transcript: string
}

const stretch = (i: AgendaPointDoneInput) =>
  ['# The call’s agenda', ...i.agenda.map((t, n) => `${n + 1}. ${t}`), '', '# What was said since this point started', i.transcript].join('\n')

export const callsAgendaPointDone: DecisionKindSpecFull<AgendaPointDoneInput, 'done' | 'not_done'> = {
  id: 'calls.agenda_point_done',
  module: 'calls',
  title: 'Is this agenda point done, by what was said in the call?',
  instructions:
    'People in a video call work through an agenda. Below is the agenda and the transcript of what they said (and wrote in the call’s chat) since the agenda point in question started. Did someone in the call say this point is done, settled or finished — or did they clearly close it and move on to another point?',
  choices: ['done', 'not_done'],
  criteria: {
    done: 'Someone says the point is done, settled, decided, covered or finished, or the people close it explicitly and turn to the next point.',
    not_done: 'The point is still being discussed, was only mentioned, was postponed or left open, or the transcript says nothing about finishing it.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) => stretch(i) + `\n\n# The agenda point\n${i.point}`,
  batch: {
    state: stretch,
    question: (i) => `The agenda point: "${i.point}"`,
  },
  logInput: (i) => ({ callId: i.callId, pointId: i.pointId }),
}

export const CALLS_DECISION_SPECS = [callsAgendaPointDone] as const
