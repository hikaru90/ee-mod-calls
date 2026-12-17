import type { CallChatMessageDto, CallDto, TranscriptSegmentDto } from '../published/client'

// The call line and its label are published by the calls module (Messages reads them, never Calls).
import { callLineLabel, durationLabel, type CallLine } from '../published/format'
import { m } from './m'
export { callLineLabel, durationLabel, type CallLine }

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * The running clock in the call: how long it has been going since `since`
 * (the server's answeredAt — the same moment for everyone, kept on a rejoin),
 * "mm:ss", from an hour on "h:mm:ss". A browser clock slightly behind the
 * server's reads "00:00", never a negative time.
 */
export function callClock(since: string, nowMs: number): string {
  const total = Math.max(0, Math.floor((nowMs - Date.parse(since)) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export type ReadingTurn = {
  key: string
  speakerName: string
  guest: boolean
  chat: boolean
  at: string
  text: string
  /** A chat line's pasted image (wish 4fbf9991); null otherwise. */
  image: { id: string; name: string } | null
}

/**
 * The transcript page's turns: the segments (already merged by time on the
 * server) and the call's chat lines, by time; one speaker's spoken segments in
 * a row joined into one turn, each chat line its own turn (marked chat); each
 * with its time since the call started (`since`, the call's answer time) on
 * the call clock.
 */
export function readingTurns(
  segments: readonly TranscriptSegmentDto[],
  since: string,
  chat: readonly CallChatMessageDto[],
): ReadingTurn[] {
  type Item = { at: number; turn: ReadingTurn & { speakerId: string } }
  const items: Item[] = [
    ...segments.map((s) => ({
      at: Date.parse(s.startedAt),
      turn: {
        key: `s${s.seq}`,
        speakerId: s.speakerId,
        speakerName: s.speakerName,
        guest: s.speakerKind === 'guest',
        chat: false,
        at: callClock(since, Date.parse(s.startedAt)),
        text: s.text,
        image: null,
      },
    })),
    ...chat.map((m) => ({
      at: Date.parse(m.createdAt),
      turn: {
        key: `c${m.seq}`,
        speakerId: m.authorId,
        speakerName: m.authorName,
        guest: m.authorKind === 'guest',
        chat: true,
        at: callClock(since, Date.parse(m.createdAt)),
        text: m.body,
        image: m.image ? { id: m.image.id, name: m.image.name } : null,
      },
    })),
  ]
  // Stable: segments keep the server's order among themselves, and come before a chat line at the same moment.
  items.sort((a, b) => a.at - b.at)
  const turns: (ReadingTurn & { speakerId: string })[] = []
  for (const { turn } of items) {
    const last = turns.at(-1)
    if (!turn.chat && last && !last.chat && last.speakerId === turn.speakerId) {
      last.text = `${last.text} ${turn.text}`
      continue
    }
    turns.push({ ...turn })
  }
  return turns.map(({ speakerId: _speakerId, ...t }) => t)
}


export type CallHistory = {
  outcome: string
  /** missed = something you did not pick up (shown in the destructive colour). */
  tone: 'normal' | 'missed' | 'muted'
  direction: 'incoming' | 'outgoing'
  live: boolean
}

/** One call as `me` sees it on the calls page. */
export function historyOf(call: CallDto, me: string): CallHistory {
  const direction = call.startedBy === me ? 'outgoing' : 'incoming'
  const mine = call.participants.find((p) => p.userId === me)
  const out = (outcome: string, tone: CallHistory['tone'], live = false): CallHistory => ({ outcome, tone, direction, live })
  switch (call.state) {
    case 'scheduled':
      return out(call.externalUrl ? m.calls_history_other_service() : m.calls_history_open_to_join(), 'normal', true)
    case 'ringing':
      return out(m.calls_history_ringing(), 'normal', true)
    case 'active':
      return out(m.calls_history_in_progress(), 'normal', true)
    case 'missed':
      return direction === 'outgoing' ? out(m.calls_history_no_answer(), 'muted') : out(m.calls_list_missed(), 'missed')
    case 'declined':
      return direction === 'outgoing' ? out(m.calls_history_declined(), 'muted') : out(m.calls_history_you_declined(), 'muted')
    case 'cancelled':
      return out(m.calls_history_called_off(), 'muted')
    case 'ended': {
      if (direction === 'incoming' && mine && mine.joinedAt === null) {
        return mine.response === 'declined' ? out(m.calls_history_you_declined(), 'muted') : out(m.calls_list_missed(), 'missed')
      }
      const seconds =
        call.answeredAt && call.endedAt ? (new Date(call.endedAt).getTime() - new Date(call.answeredAt).getTime()) / 1000 : 0
      return out(m.calls_history_call_duration({ duration: durationLabel(seconds) }), 'normal')
    }
  }
}

/** The /calls page's load key (invalidated when a live call ends). */
export const CALLS_DEPENDENCY = 'app:calls'

/**
 * A written summary (recap) as runs of plain and bold text (wish 12-16: the
 * model marks its title **like this** and the page showed the asterisks).
 * Only the bold markup is read — a closed `**…**` pair on one line; an
 * unpaired `**` stays as written. The page renders bold runs as <strong>.
 */
export function boldRuns(text: string): { text: string; bold: boolean }[] {
  const runs: { text: string; bold: boolean }[] = []
  const pair = /\*\*([^*\n]+?)\*\*/g
  let at = 0
  for (const match of text.matchAll(pair)) {
    if (match.index > at) runs.push({ text: text.slice(at, match.index), bold: false })
    runs.push({ text: match[1], bold: true })
    at = match.index + match[0].length
  }
  if (at < text.length) runs.push({ text: text.slice(at), bold: false })
  return runs
}
