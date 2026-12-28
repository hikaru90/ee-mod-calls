import type { CallContextPort, CallLogPort } from './context-port'
import { randomUUID } from 'node:crypto'
import { recapTodoDto, type RecapTodo, type RecapTodoDto, type RecapTodoStore } from './recap-todos'
import type {
  TranscriptSegmentDto,
  CallChatMessageDto,
  CallChatPage,
  CallTranscriptDto,
  GuestInvitation,
  ScheduleResult,
  GuestPageView,
  GuestJoinDto,
  CallDto,
  CallBrainDto,
  BrainAnswerDto,
  CallTokenDto,
  CallCalendarPlacement,
  CallAgendaPointDto,
} from './published/wire'
import {
  brainListening,
  brainOff,
  brainOn,
  heardChat,
  brainTurnedOnBy,
  heardSegments,
  heardTranscriptText,
  heardTurns,
  MAX_BRAIN_ANSWER,
  MAX_BRAIN_QUESTION,
  openListen,
  shareBrainAnswer,
  type BrainAnswerStore,
  type CallBrain,
} from './brain'
import {
  CHAT_PAGE,
  chatTurns,
  parseChatBody,
  MAX_CHAT_IMAGE_BYTES,
  parseChatImage,
  type CallChatStore,
  type ChatImageInfo,
  type ChatImageUpload,
  type ChatMessage,
} from './chat'
import {
  AGENDA_BY_DECISION,
  AGENDA_CHECK_CHARS,
  AGENDA_CHECK_GAP_MS,
  agendaSegments,
  nextPoint,
  parseAgenda,
  pointsToCheck,
  setAgenda,
  tickPoint,
  type AgendaPoint,
  type AgendaSegment,
} from './agenda'
import type { AgendaPointDoneInput } from './decision-kinds'
import { CallsError } from './errors'
import {
  guestJoinUrl,
  guestLinkStatus,
  guestSlot,
  guestWindow,
  cancellationEmail,
  hashGuestToken,
  invitationEmail,
  newGuestToken,
  parseExternalUrl,
  parseGuestEmails,
  parseGuestName,
  parseTimeZone,
  scheduleOf,
  type GuestLinkStatus,
} from './guests'
import type { CallSettings, CallSettingsStore } from './settings'
import type { MissedSeenStore } from './missed-seen'
import { mintGuestToken, mintRoomToken, type LiveKitConfig, type RoomControl } from './livekit'
import {
  accept,
  addGuests,
  addMembers,
  cancelMeeting,
  decline,
  expireWindow,
  forceEnd,
  guestIdentity,
  hangup,
  inRoom,
  isLive,
  isRinging,
  waitingFor,
  isWindowed,
  joined,
  left,
  nameGuest,
  newCall,
  reissueGuestLinks,
  rescheduleMeeting,
  revokeGuest,
  RING_TIMEOUT_MS,
  setTranscribe,
  setCallTranscription,
  ringUntil,
  roomFinished,
  sameRecord,
  timeout,
  windowClosesAt,
  WINDOW_GRACE_MS,
} from './state'
import {
  CALL_CONTEXT_KINDS,
  type CallContextKind,
  type CallPerson,
  type CallRecord,
  type CallsDirectory,
  type CallsStore,
  type Guest,
} from './store'
import type { Locale, ModuleChatImages, ModulePrivacyView } from 'eigen-sdk/official'
import { callsErrorMessages } from './error-messages'
import { MAX_CHUNK_BYTES, MAX_CHUNK_MS, MAX_SEGMENT_TEXT, mergeTurns, type TranscriptSegment, type TranscriptStore } from './transcript'

/**
 * Calls core (plan/video-calls.md §1). Starts calls for a DM, a channel or a
 * meeting; who may be in one is the context's business (CallContextPort →
 * Messages) or, for a meeting, its invite list. Membership is checked on
 * every action and a call someone may not see answers "not found" (fail
 * closed). Room tokens go to people only — never to an agent.
 */

export const MAX_MEETING_INVITEES = 50
export const MAX_TITLE = 200
/** A meeting's notes (kept on its calendar event, whose own limit this is). */
export const MAX_NOTES = 5000
export const LIST_LIMIT = 50

export type Actor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }

export type StartInput = {
  contextKind: CallContextKind
  /** The DM/channel conversation id; absent for a meeting. */
  contextId?: string | null
  /** A meeting's invitees. */
  userIds?: string[]
  /** A meeting's title (derived from the invitees when absent). */
  title?: string | null
}

export type CallsDeps = {
  store: CallsStore
  contexts: CallContextPort
  /** Told once when a DM/channel call is over (its history line in the conversation). */
  log: CallLogPort
  directory: CallsDirectory
  /** Read at use time; throws not_configured when LiveKit is not set up. */
  livekit: () => LiveKitConfig
  rooms: RoomControl
  /** Company mail (the email module's transactional sending) for guest invitations. */
  mail: CallsMail
  /** The console's public origin (guest links), read at use time. */
  origin: () => Promise<string>
  companyName: () => Promise<string | null>
  /** The company's language: what a guest (no account) reads, and the words the server writes into a call (its derived title). */
  companyLocale: () => Promise<Locale>
  /** Call transcript segments (./transcript.ts). */
  transcripts: TranscriptStore
  /** Speech to text for one chunk (the gateway's transcription, on the company's provider in the live wiring). */
  speech: CallSpeech
  /** The Company Brain's answers and recaps (./brain.ts) — called only on an explicit ask. */
  brain: CallBrain
  /** The Brain's answers, private to their askers until shared. */
  brainAnswers: BrainAnswerStore
  /** A recap's to-dos, read out of it once ("Todos übernehmen", ./recap-todos.ts). */
  recapTodos: RecapTodoStore
  /** The company's call settings (wish 94e80c70, ./settings.ts): set by admins, carried in every join token. */
  settings: CallSettingsStore
  /** When each person last looked at their missed calls (wish 59c52197, ./missed-seen.ts). */
  missedSeen: MissedSeenStore
  /** The call's chat (./chat.ts): what the people in it write to each other. */
  chat: CallChatStore
  /** Wish 1f63200c: places a call set up here in its host's calendar (Calendar's port in the live wiring). */
  calendar: CallsCalendar
  /** Wish bfee466e: rings people outside the app (an OS notification with Join) and stops it again. */
  ring: CallRingNotice
  /**
   * Wish round 12-10: Clef's calls.agenda_point_done over one transcript stretch,
   * one answer per point, in order (pickMany in the live wiring).
   */
  agendaJudge: CallAgendaJudge
  /** A pasted image shrunk like a Messages image (the core's compression: chatImagesOf(ctx) in the live wiring). */
  chatImages: ModuleChatImages
  /**
   * Privacy mode (coreApi 1.4.0; privacyOf(ctx).forViewer in the live wiring): the rule for one
   * viewer (null: no one in particular — a guest, the name LiveKit shows everyone in the room, the
   * call's shared recap). Applied to what people are shown; what is stored, rung, notified and
   * mailed keeps real names.
   */
  privacy: CallsPrivacy
  /**
   * CRM groundwork C0: a call that is over goes to the core's interaction ledger (./interactions.ts;
   * callsReporter over interactionsOf(ctx) in the live wiring).
   */
  interactions: CallInteractionsSink
  /** The organiser's time zone (theirs, else the company's): a called-off meeting's mail names its time in it (timeOf(ctx).zoneOf live). */
  zoneOf: (userId: string) => Promise<string>
  now?: () => Date
  newId?: () => string
}

/** Where a call that is over is reported (the interaction ledger). */
export type CallInteractionsSink = { reportCall(rec: CallRecord): Promise<unknown> }

/** The privacy rule as Calls applies it: who is hidden from a viewer, and how a person reads. */
export type CallsPrivacyView = Pick<ModulePrivacyView, 'on' | 'isHidden' | 'displayName'>
export type CallsPrivacy = (viewerId: string | null) => Promise<CallsPrivacyView>

/**
 * Wish bfee466e: a call ringing for people, told outside the app (push to their
 * devices: an OS notification with a Join action), and told again when it stops
 * ringing for them (answered, declined, cancelled, missed) so the notification
 * closes. Fire-and-log: a failed notice never fails the call itself.
 */
export type CallRingNotice = {
  ringing(input: { call: CallDto; userIds: string[] }): Promise<void>
  stopped(input: { callId: string; userIds: string[] }): Promise<void>
  /** Wish 59c52197: they looked at their missed calls (the newest is `callId`): its notice closes, their open tabs count again. */
  missedSeen(input: { userId: string; callId: string }): Promise<void>
  /** Wish round 12-10: people are in a scheduled call these invitees have not joined (once per call per person). */
  waiting(input: { call: CallDto; userIds: string[] }): Promise<void>
  /**
   * A planned meeting, told to its invited colleagues (never to whoever did it): they were added to it
   * (wish 82d4a652), it moved to a new time (calls.reschedule), or it was called off (calls.cancel).
   */
  meeting(input: { kind: MeetingNoticeKind; call: CallDto; userIds: string[] }): Promise<void>
}

export type MeetingNoticeKind = 'added' | 'moved' | 'cancelled'

/**
 * One chunk of someone's microphone → its text ("" = no speech). `userId` is
 * whom the usage is attributed to (the speaker; for a guest, the host). Throws
 * CallsError('unavailable') when the server has no speech-to-text set up.
 */
export type CallSpeech = (input: { userId: string; audio: { bytes: Uint8Array; format: string } }) => Promise<string>

/** Is each agenda point done by what was said? One answer per item, in order. */
export type CallAgendaJudge = (input: { requestedBy: string; items: AgendaPointDoneInput[] }) => Promise<('done' | 'not_done')[]>

/** One recorded chunk of a person's own microphone, as uploaded (never stored). */
// The wire formats (what the browser reads): the core's, $lib/calls/wire.
export type {
  TranscriptSegmentDto,
  CallChatMessageDto,
  CallChatPage,
  CallTranscriptDto,
  GuestInvitation,
  ScheduleResult,
  GuestPageView,
  GuestJoinDto,
  CallParticipantDto,
  CallDto,
  SharedBrainAnswerDto,
  CallBrainDto,
  BrainAnswerDto,
  CallGuestDto,
  CallTokenDto,
} from './published/wire'

/**
 * One chunk of a microphone. `ageMs` (optional, 0 when absent): how long ago
 * the recording ended, measured by the browser's own clock — a chunk sent again
 * after a failure (wish 671fb8e9) keeps its place on the server's clock
 * without trusting the browser's wall time.
 */
export type TranscriptChunk = { bytes: Uint8Array; format: string; durationMs: number; ageMs?: number }

/** A chunk sent again this long after its recording ended is refused (the browser stops retrying by then). */
export const MAX_CHUNK_AGE_MS = 6 * 60 * 60_000
/** A chunk recorded before the call ended is still taken this long after it ended (the last chunk, a retry). */
export const LATE_CHUNK_MS = 30 * 60_000

/** A call set up here, as its host's calendar event (wish 1f63200c). */
export type CallCalendarEvent = {
  callId: string
  title: string
  startsAt: Date
  endsAt: Date
  timeZone: string
  /** The colleagues invited: guests of the event, so it is in their calendars too. */
  memberIds: string[]
  /** What the host wrote for the meeting: the event's notes. */
  notes: string | null
}

/** Calendar as Calls reaches it: 'off' when Calendar is not running on this server; a refusal throws. */
export type CallsCalendar = {
  place(userId: string, event: CallCalendarEvent): Promise<'placed' | 'off'>
}

/**
 * How Calls mails guests (wish 69d2a3f1): from the organiser's own mailbox when they have one (Email's
 * `email.personal-mail`: filed in their Sent, like a mail from the Inbox), else company mail
 * (mailOf(ctx).company). Every result says which way it went (`sentFrom`).
 */
export type CallsMail = {
  isConfigured(): Promise<boolean>
  send(input: { to: string; subject: string; html: string; text: string; replyTo?: string }): Promise<unknown>
  ownMailbox(userId: string): Promise<{ id: string; address: string } | null>
  sendFromMailbox(
    userId: string,
    mail: { mailboxId: string; to: Array<{ name: string | null; address: string }>; subject: string; text: string; html: string; replyTo?: string },
  ): Promise<{ sent: true; messageId: string } | { sent: false; reason: string }>
}

/** Which way guest mail went: the organiser's mailbox (in their Sent), company mail, or none (mail not set up). */
export type SentFrom = 'mailbox' | 'company' | null

/** A windowed meeting from the New call dialog (proposal 844bab56). */
export type ScheduleInput = {
  /** Colleagues to invite (company members). */
  userIds?: string[]
  /** Guests' email addresses (people outside the company). */
  guests?: unknown
  title?: string | null
  /** Notes for the meeting (round 12-10): they go on its calendar event. */
  notes?: string | null
  /** null / absent: now. */
  startsAt?: Date | null
  /** Default DEFAULT_DURATION_MINUTES. */
  durationMinutes?: number | null
  /** Another provider's call link (Zoom, Teams, Google Meet …): no room of our own. */
  externalUrl?: string | null
  /**
   * "Call now": start an instant call of our own with nobody invited yet; the
   * host invites guests and colleagues from inside the call (calls.invite_guests).
   * Only for now and on our own server.
   */
  inviteLater?: boolean
  /** The host's IANA time zone: the invitation shows times in it. */
  timeZone: unknown
  /** Booked for a calendar event (Calendar's Add call): the event already carries it, so it is not placed again. */
  fromCalendarEvent?: boolean
  /** The agenda (wish round 12-10): [{ title, plannedMinutes? }] in order; absent: none. */
  agenda?: unknown
}

/** What a LiveKit webhook means for a call (webhook.ts maps the signed event to this). */
export type CallWebhookEvent =
  | { kind: 'participant_joined' | 'participant_left'; room: string; identity: string }
  | { kind: 'room_finished'; room: string }

/** One person's view of a call: the DTO, and whether it is ringing for them. */
export type CallView = { call: CallDto; ringing: boolean }

export type CallsService = ReturnType<typeof createCallsService>

const iso = (d: Date | null) => (d ? d.toISOString() : null)

const segmentDto = (s: TranscriptSegment): TranscriptSegmentDto => ({
  seq: s.seq,
  speakerId: s.speakerId,
  speakerKind: s.speakerKind,
  speakerName: s.speakerName,
  startedAt: s.startedAt.toISOString(),
  endedAt: s.endedAt.toISOString(),
  text: s.text,
})
const chatDto = (
  m: ChatMessage,
  images: ReadonlyMap<string, ChatImageInfo>,
): CallChatMessageDto => {
  const image = m.imageId ? images.get(m.imageId) : undefined
  if (m.imageId && !image)
    throw new Error(`calls: chat line ${m.seq} names image ${m.imageId}, which is not stored`)
  return {
    seq: m.seq,
    authorId: m.authorId,
    authorKind: m.authorKind,
    authorName: m.authorName,
    body: m.body,
    image: image ?? null,
    createdAt: m.createdAt.toISOString(),
  }
}

/** A chat cursor: absent (from the start) or a seq. */
function chatSince(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) throw new CallsError('invalid', 'calls_err_since_seq')
  return raw
}

const displayName = (p: CallPerson | undefined) => (p ? p.name.trim() || p.email : null)

/** The people (by id) as one viewer is shown them, and the rule that masked them. */
type Shown = { people: Map<string, CallPerson>; view: CallsPrivacyView }

/** A call someone else started, over, that the person neither joined nor declined: the /calls row's "Missed". */
const missedBy = (r: CallRecord, userId: string) =>
  (r.call.state === 'missed' || r.call.state === 'ended') &&
  r.call.startedBy !== userId &&
  r.participants.some((p) => p.userId === userId && p.joinedAt === null && p.response !== 'declined')
/** Owners and admins moderate calls and set the company's call settings. */
const isAdmin = (role: 'owner' | 'admin' | 'member' | null) => role === 'owner' || role === 'admin'

/** At most this many colleagues are added to a call at once. */
export const MAX_ADDED_MEMBERS = 50

function parseMemberIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ADDED_MEMBERS || !raw.every((u) => typeof u === 'string' && u.length > 0)) {
    throw new CallsError('invalid', 'calls_err_people_list', { max: MAX_ADDED_MEMBERS })
  }
  return [...new Set(raw as string[])]
}

export function createCallsService(d: CallsDeps) {
  const now = () => (d.now ? d.now() : new Date())
  const newId = () => (d.newId ? d.newId() : randomUUID())

  async function peopleById(): Promise<Map<string, CallPerson>> {
    return new Map((await d.directory.listPeople()).map((p) => [p.id, p]))
  }

  /**
   * The company's people as this viewer is shown them (privacy mode on): a hidden member's name
   * reads "Hidden person", a shown member's is their name, never their email (the masked entries
   * carry no address: they only name people). Off: the directory as it is.
   */
  async function shownTo(viewerId: string | null): Promise<Shown> {
    const [people, view] = await Promise.all([peopleById(), d.privacy(viewerId)])
    if (!view.on) return { people, view }
    return { people: new Map([...people].map(([id, p]) => [id, { id, name: view.displayName(p), email: '' }])), view }
  }
  const peopleFor = async (viewerId: string | null) => (await shownTo(viewerId)).people

  /**
   * A stored speaker's or author's name as the viewer is shown it: with privacy mode on, a member
   * of the company reads as the directory shows them now ("Hidden person" when hidden). Off, a
   * guest, or a former member: as stored.
   */
  function shownName(s: Shown, id: string, kind: 'member' | 'guest', stored: string): string {
    if (!s.view.on || kind !== 'member') return stored
    return s.people.get(id)?.name ?? stored
  }
  const shownSegments = (s: Shown, rows: TranscriptSegment[]): TranscriptSegment[] =>
    s.view.on ? rows.map((x) => ({ ...x, speakerName: shownName(s, x.speakerId, x.speakerKind, x.speakerName) })) : rows
  const shownChat = (s: Shown, rows: ChatMessage[]): ChatMessage[] =>
    s.view.on ? rows.map((m) => ({ ...m, authorName: shownName(s, m.authorId, m.authorKind, m.authorName) })) : rows

  /** The record as of now: a ring window (or meeting window) that closed reads as over even before the sweep stores it. */
  const current = (rec: CallRecord) => expireWindow(timeout(rec, now()), now())

  function dto(raw: CallRecord, people: Map<string, CallPerson>, opts: { forGuest?: boolean } = {}): CallDto {
    const rec = current(raw)
    const { call } = rec
    const guestsByIdentity = new Map(rec.guests.map((g) => [guestIdentity(g.id), g]))
    const participantOf = (userId: string) => rec.participants.find((p) => p.userId === userId)
    const answered = rec.participants
      .filter((p) => p.userId !== call.startedBy && p.joinedAt !== null)
      .map((p) => p.joinedAt!.getTime())
    return {
      id: call.id,
      contextKind: call.contextKind,
      contextId: call.contextId,
      title: call.title,
      startedBy: call.startedBy,
      startedByName: displayName(people.get(call.startedBy)) ?? 'Agent',
      state: call.state,
      startedAt: call.startedAt.toISOString(),
      answeredAt: answered.length > 0 ? new Date(Math.min(...answered)).toISOString() : null,
      endedAt: iso(call.endedAt),
      ringUntil: ringUntil(rec).toISOString(),
      participants: rec.participants
        .filter((p) => !(opts.forGuest && guestsByIdentity.get(p.userId)?.revokedAt))
        .map((p) => {
          const g = guestsByIdentity.get(p.userId)
          return {
            userId: p.userId,
            name: g ? (g.displayName ?? (opts.forGuest ? 'Guest' : g.email)) : (displayName(people.get(p.userId)) ?? 'Former member'),
            guest: g !== undefined,
            response: p.response,
            joinedAt: iso(p.joinedAt),
            leftAt: iso(p.leftAt),
            inRoom: inRoom(p),
            transcribing: p.transcribe,
          }
        }),
      scheduledStart: iso(call.scheduledStart),
      scheduledEnd: iso(call.scheduledEnd),
      closesAt: isWindowed(rec) ? windowClosesAt(rec).toISOString() : null,
      externalUrl: call.externalUrl,
      transcriptionOff: call.transcriptionOffBy === null
        ? null
        : {
            by: call.transcriptionOffBy,
            byName: (() => {
              const g = guestsByIdentity.get(call.transcriptionOffBy)
              return g ? (g.displayName ?? 'Guest') : (displayName(people.get(call.transcriptionOffBy)) ?? 'Former member')
            })(),
          },
      guests: opts.forGuest
        ? []
        : rec.guests.map((g) => {
            const p = participantOf(guestIdentity(g.id))
            return { id: g.id, email: g.email, name: g.displayName, revoked: g.revokedAt !== null, joined: !!p?.joinedAt, inRoom: !!p && inRoom(p) }
          }),
      brain: brainDto(rec, people, opts),
      agenda: call.agenda.map((p) => agendaPointDto(p, rec, people)),
    }
  }

  function participantName(rec: CallRecord, people: Map<string, CallPerson>, id: string): string {
    const g = rec.guests.find((x) => guestIdentity(x.id) === id)
    return g ? (g.displayName ?? 'Guest') : (displayName(people.get(id)) ?? 'Former member')
  }

  function agendaPointDto(p: AgendaPoint, rec: CallRecord, people: Map<string, CallPerson>): CallAgendaPointDto {
    const byTranscript = p.doneBy === AGENDA_BY_DECISION
    return {
      id: p.id,
      title: p.title,
      plannedMinutes: p.plannedMinutes,
      startedAt: p.startedAt,
      endedAt: p.endedAt,
      doneAt: p.doneAt,
      doneByName: p.doneBy === null || byTranscript ? null : participantName(rec, people, p.doneBy),
      doneByTranscript: byTranscript,
    }
  }

  function brainDto(rec: CallRecord, people: Map<string, CallPerson>, opts: { forGuest?: boolean }): CallBrainDto {
    const open = brainListening(rec) ? openListen(rec) : null
    const nameOf = (userId: string) => displayName(people.get(userId)) ?? 'Former member'
    return {
      listening: open !== null,
      by: open?.onBy ?? null,
      byName: open ? nameOf(open.onBy) : null,
      since: open ? open.onAt.toISOString() : null,
      turnedOnBy: opts.forGuest ? [] : brainTurnedOnBy(rec),
      shared: opts.forGuest
        ? []
        : rec.brainShared.map((a) => ({
            id: a.id,
            askedBy: a.askedBy,
            askedByName: nameOf(a.askedBy),
            question: a.question,
            answer: a.answer,
            askedAt: a.askedAt.toISOString(),
            sharedAt: a.sharedAt.toISOString(),
          })),
    }
  }

  /** The Company Brain is for the company's people: guests (and anyone else) are refused before any call is read. */
  async function brainMember(userId: string): Promise<void> {
    if (!(await d.directory.role(userId))) throw new CallsError('forbidden', 'calls_err_brain_members_only')
  }

  /** In this live call right now (accepted it). */
  function inTheCall(rec: CallRecord, userId: string): void {
    if (!isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_call_over')
    const p = rec.participants.find((x) => x.userId === userId)
    if (!p || p.response !== 'accepted') throw new CallsError('conflict', 'calls_err_join_first')
  }

  /** Who was in the call, by name (guests marked) — for the Brain's prompt. */
  function peopleInCall(view: CallDto): string[] {
    return view.participants.filter((p) => p.joinedAt !== null).map((p) => (p.guest ? `${p.name} (guest)` : p.name))
  }

  /** What the Brain heard in this call (only while it listened) — said and written in its chat — as it reads it. */
  async function heardText(rec: CallRecord, view: CallDto, s: Shown): Promise<string> {
    const at = now()
    const heard = heardSegments(rec, shownSegments(s, await d.transcripts.list(rec.call.id)), at)
    const written = heardChat(rec, shownChat(s, await allChat(rec.call.id)), at)
    return heardTranscriptText(mergeTurns(heardTurns(heard), chatTurns(written)), new Date(view.answeredAt ?? view.startedAt))
  }

  /**
   * Wish 1f63200c: the call set up here goes into its host's calendar. The call stands
   * whatever the calendar says: a refusal is reported in the result (and logged), never swallowed.
   */
  async function placeInCalendar(userId: string, event: CallCalendarEvent): Promise<CallCalendarPlacement> {
    try {
      return { state: await d.calendar.place(userId, event) }
    } catch (err) {
      console.error('[calls] placing a call in its host’s calendar failed', { callId: event.callId, err })
      return { state: 'failed', error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** Every line of a call's chat (paged through the store). */
  const joinedIt = (rec: CallRecord, userId: string) => rec.participants.some((p) => p.userId === userId && p.joinedAt !== null)

  /**
   * The call's recap from its whole transcript + chat, stored as the call's one shared recap. Every
   * member reads it, so its people are named as no one in particular is shown them (privacy mode).
   */
  async function writeCallRecap(userId: string, rec: CallRecord): Promise<string> {
    const id = rec.call.id
    const s = await shownTo(null)
    const view = dto(rec, s.people)
    const said = heardTranscriptText(
      mergeTurns(heardTurns(shownSegments(s, await d.transcripts.list(id))), chatTurns(shownChat(s, await allChat(id)))),
      new Date(view.answeredAt ?? view.startedAt),
    )
    if (said.trim() === '') throw new CallsError('conflict', 'calls_err_no_transcript')
    const recap = (await d.brain.recap({ userId, callTitle: rec.call.title, people: peopleInCall(view), heard: said, whole: true })).trim()
    if (recap === '') throw new Error(`calls: the model gave an empty call recap (${id})`)
    // The dashboard's one line on what the call was about (owner 2026-12-21), written once with the recap.
    const topic = (await d.brain.recapTopic({ userId, callTitle: rec.call.title, recap })).trim()
    if (topic === '') throw new Error(`calls: the model gave an empty topic line for a call recap (${id})`)
    await d.brainAnswers.saveCallRecap(id, userId, recap, now(), topic)
    return recap
  }

  /** Who reads a call's shared recap: every company member; a DM call's, only its participants. */
  async function recapReadable(userId: string, id: string): Promise<CallRecord> {
    const rec = await d.store.get(id)
    if (!rec) throw new CallsError('not_found', 'calls_err_call_not_found')
    if (rec.call.contextKind === 'dm' && !(rec.participants.some((p) => p.userId === userId) && (await eligible(userId, rec)))) {
      throw new CallsError('not_found', 'calls_err_call_not_found')
    }
    return rec
  }

  /**
   * The current recap's to-dos, read out of it on the first ask after it was written (the model
   * writes the list, ./brain.ts recapTodoMessages) and kept, so every reader sees the same list.
   */
  async function currentRecapTodos(userId: string, id: string): Promise<{ recap: string; todos: RecapTodo[] }> {
    await brainMember(userId)
    const rec = await recapReadable(userId, id)
    const recap = (await d.brainAnswers.callRecaps([id])).get(id)
    if (recap === undefined) throw new CallsError('conflict', 'calls_err_no_summary')
    const kept = await d.recapTodos.list(id, recap)
    if (kept !== null) return { recap, todos: kept }
    const texts = await d.brain.recapTodos({ userId, callTitle: rec.call.title, recap })
    await d.recapTodos.save(id, recap, texts.map((text) => ({ id: newId(), text })))
    // Kept by this request or by one that read them at the same time; none: the recap was rewritten meanwhile.
    const read = await d.recapTodos.list(id, recap)
    if (read === null) throw new CallsError('conflict', 'calls_err_summary_rewritten')
    return { recap, todos: read }
  }

  async function allChat(callId: string): Promise<ChatMessage[]> {
    const out: ChatMessage[] = []
    for (;;) {
      const page = await d.chat.list(callId, out.at(-1)?.seq, CHAT_PAGE)
      out.push(...page)
      if (page.length < CHAT_PAGE) return out
    }
  }

  /** DTOs for chat lines, their images' display loaded once. */
  async function chatDtos(rows: ChatMessage[]): Promise<CallChatMessageDto[]> {
    const ids = rows.flatMap((m) => (m.imageId ? [m.imageId] : []))
    const images = ids.length > 0 ? await d.chat.imageInfo(ids) : new Map<string, ChatImageInfo>()
    return rows.map((m) => chatDto(m, images))
  }

  /** One read of a call's chat after `since`, its authors named as this viewer is shown them. */
  async function chatPage(callId: string, since: number | undefined, viewerId: string | null): Promise<CallChatPage> {
    const rows = await d.chat.list(callId, since, CHAT_PAGE + 1)
    return { messages: await chatDtos(shownChat(await shownTo(viewerId), rows.slice(0, CHAT_PAGE))), hasMore: rows.length > CHAT_PAGE }
  }

  /** Stores a pasted image and its line (an image line has no text). */
  async function addImageLine(
    callId: string,
    author: { id: string; kind: 'member' | 'guest'; name: string },
    raw: ChatImageUpload,
  ): Promise<CallChatMessageDto> {
    // Capped, then shrunk like a Messages image (wish bda5c6b4); the stored copy keeps the column's 10 MB check.
    const parsed = parseChatImage(raw)
    let file: ChatImageUpload
    try {
      const c = await d.chatImages.compress(parsed)
      file = { name: c.name, mime: c.mime ?? parsed.mime, bytes: c.bytes }
    } catch (err) {
      throw new CallsError('invalid', 'calls_err_image_unreadable')
    }
    if (file.bytes.byteLength > MAX_CHAT_IMAGE_BYTES)
      throw new CallsError('invalid', 'calls_err_image_too_large', { mb: MAX_CHAT_IMAGE_BYTES / 1024 / 1024 })
    const imageId = newId()
    const at = now()
    await d.chat.addImage({
      id: imageId,
      callId,
      uploadedBy: author.id,
      name: file.name,
      mime: file.mime,
      size: file.bytes.byteLength,
      bytes: file.bytes,
      createdAt: at,
    })
    const line = await d.chat.add({
      callId,
      authorId: author.id,
      authorKind: author.kind,
      authorName: author.name,
      body: '',
      imageId,
      createdAt: at,
    })
    return (await chatDtos([line]))[0]!
  }

  async function imageOf(
    callId: string,
    imageId: string,
  ): Promise<{ mime: string; bytes: Uint8Array }> {
    const img = await d.chat.image(callId, imageId)
    if (!img) throw new CallsError('not_found', 'calls_err_image_not_found')
    return { mime: img.mime, bytes: img.bytes }
  }

  /** A member may read a call's chat: in it now (accepted, live), or was in it (joined at least once). */
  function readsChat(rec: CallRecord, userId: string): boolean {
    const p = rec.participants.find((x) => x.userId === userId)
    if (!p) return false
    return p.joinedAt !== null || (isLive(rec.call.state) && p.response === 'accepted')
  }

  /** A call on another provider has no chat of ours. */
  function chatHere(rec: CallRecord): void {
    if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service')
  }

  /** A guest's link, usable now, of a guest who joined with a name. */
  async function chattingGuest(token: string): Promise<{ rec: CallRecord; guest: Guest & { displayName: string } }> {
    const { rec, guest } = await usableGuest(token)
    chatHere(rec)
    if (!guest.displayName) throw new CallsError('conflict', 'calls_err_join_first')
    return { rec, guest: { ...guest, displayName: guest.displayName } }
  }

  function parseQuestion(raw: unknown): string {
    if (typeof raw !== 'string') throw new CallsError('invalid', 'calls_err_question_text')
    const q = raw.trim()
    if (q === '') throw new CallsError('invalid', 'calls_err_ask_question')
    if (q.length > MAX_BRAIN_QUESTION) throw new CallsError('invalid', 'calls_err_question_too_long', { max: MAX_BRAIN_QUESTION })
    return q
  }

  /** May this person be in (and see) this call right now? Fail closed. */
  async function eligible(userId: string, rec: CallRecord): Promise<boolean> {
    if (!(await d.directory.role(userId))) return false
    const { contextKind, contextId } = rec.call
    if (contextKind === 'meeting') return rec.participants.some((p) => p.userId === userId)
    // Wish 521aa770: a colleague added to a live DM/channel call later (invited after it started, by
    // someone in it) is in it without being in the conversation. The conversation's own people
    // (invited at the start) keep needing the conversation: losing it loses the call.
    const startedAt = rec.call.startedAt.getTime()
    if (isLive(rec.call.state) && rec.participants.some((p) => p.userId === userId && p.invitedAt.getTime() > startedAt)) return true
    if (contextId === null) return false
    return d.contexts.isMember(userId, contextKind, contextId)
  }

  /** When a DM/channel call is over: the conversation's history line (meetings have none). */
  async function logEnded(rec: CallRecord): Promise<void> {
    const { call } = rec
    if (call.contextKind === 'meeting' || call.contextId === null) return
    const state = call.state
    if (state !== 'ended' && state !== 'missed' && state !== 'declined') throw new Error(`calls: ${call.id} is not over (${state})`)
    if (!call.endedAt) throw new Error(`calls: ${call.id} is over without an end time`)
    const answers = rec.participants.filter((p) => p.userId !== call.startedBy && p.joinedAt !== null).map((p) => p.joinedAt!.getTime())
    const durationSeconds =
      state === 'ended' && answers.length > 0 ? Math.max(0, Math.round((call.endedAt.getTime() - Math.min(...answers)) / 1000)) : null
    if (state === 'ended' && durationSeconds === null) throw new Error(`calls: ${call.id} ended without an answer`)
    await d.log.callEnded({
      callId: call.id,
      contextKind: call.contextKind,
      contextId: call.contextId,
      startedBy: call.startedBy,
      outcome: state,
      durationSeconds,
      endedAt: call.endedAt,
    })
  }

  /**
   * A call that is over, to the interaction ledger (as Email's mail: after the change committed). A
   * ledger failure never undoes or fails the call: it is logged loudly with the call id (never an
   * address), and interactions.backfill repairs the gap.
   */
  async function reportEnded(rec: CallRecord): Promise<void> {
    try {
      await d.interactions.reportCall(rec)
    } catch (err) {
      console.error('[calls] interaction ledger: report failed (interactions.backfill repairs it)', {
        callId: rec.call.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  /**
   * A live call that just ended: close the room (LiveKit drops whoever is
   * still in it) and log it in its conversation. Both run; any
   * failure is thrown after (the new state is already stored).
   */
  async function afterChange(before: CallRecord, after: CallRecord): Promise<void> {
    if (!isLive(before.call.state) || isLive(after.call.state)) return
    const errors: unknown[] = []
    // Always: the join webhook may not have arrived yet, and someone may already be in the room
    // (a decline right after the call starts). Closing a room that does not exist is a no-op.
    await d.rooms.closeRoom(after.call.roomName).catch((err: unknown) => errors.push(err))
    await logEnded(after).catch((err: unknown) => errors.push(err))
    await reportEnded(after)
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, `calls: ${errors.length} follow-ups of ending ${after.call.id} failed`)
  }

  /**
   * Who a stored record rings for. `before` is judged at its own start (a ring
   * window that ran out since is still "was ringing" until it is stored as over).
   */
  const ringsFor = (rec: CallRecord, at: Date) => rec.participants.map((p) => p.userId).filter((u) => isRinging(rec, u, at))

  /** Ring notices for a change (before null = a new call). Logged, never thrown. */
  async function noticeRing(before: CallRecord | null, after: CallRecord, people?: Map<string, CallPerson>): Promise<void> {
    const callId = after.call.id
    try {
      const was = before ? new Set(ringsFor(before, before.call.startedAt)) : new Set<string>()
      const is = new Set(ringsFor(after, now()))
      const started = [...is].filter((u) => !was.has(u))
      const stopped = [...was].filter((u) => !is.has(u))
      // A ring is a notification: it names people as they are (privacy mode masks what is shown, not what is rung).
      if (started.length > 0) await d.ring.ringing({ call: dto(after, people ?? (await peopleById())), userIds: started })
      if (stopped.length > 0) await d.ring.stopped({ callId, userIds: stopped })
    } catch (err) {
      console.error(`[calls] ring notice for call ${callId} failed`, err)
    }
  }

  /** Who was already alerted that a call waits for them (call id → user ids; this process). */
  const alerted = new Map<string, Set<string>>()

  /** "People are waiting for you" for invitees who newly are (once per call per person). Logged, never thrown. */
  async function noticeWaiting(after: CallRecord): Promise<void> {
    const callId = after.call.id
    if (!isLive(after.call.state)) {
      alerted.delete(callId)
      return
    }
    try {
      const done = alerted.get(callId) ?? new Set<string>()
      const fresh = waitingFor(after, now()).filter((u) => !done.has(u))
      if (fresh.length === 0) return
      for (const u of fresh) done.add(u)
      alerted.set(callId, done)
      await d.ring.waiting({ call: dto(after, await peopleById()), userIds: fresh })
    } catch (err) {
      console.error(`[calls] waiting notice for call ${callId} failed`, err)
    }
  }

  /** A meeting notice to its invited colleagues other than `by` (logged, never thrown: the change stands). */
  async function noticeMeeting(kind: MeetingNoticeKind, rec: CallRecord, by: string, only?: string[]): Promise<void> {
    const userIds = (only ?? rec.participants.map((p) => p.userId)).filter((u) => u !== by && !u.startsWith('guest:'))
    if (userIds.length === 0) return
    try {
      await d.ring.meeting({ kind, call: dto(rec, await peopleById()), userIds })
    } catch (err) {
      console.error(`[calls] ${kind} notice for call ${rec.call.id} failed`, err)
    }
  }

  /** One mail per guest whose link still works; a failure is logged per guest and reported back. */
  async function mailGuests(
    rec: CallRecord,
    host: { id: string; name: string; email: string },
    build: (g: Guest) => { subject: string; text: string; html: string },
  ): Promise<{ mailed: number; failed: Array<{ email: string; error: string }>; sentFrom: SentFrom }> {
    const guests = rec.guests.filter((g) => !g.revokedAt)
    if (guests.length === 0) return { mailed: 0, failed: [], sentFrom: null }
    const mailer = await guestMailer(host.id)
    if (mailer.sentFrom === null) return { mailed: 0, failed: [], sentFrom: null }
    let mailed = 0
    const failed: Array<{ email: string; error: string }> = []
    for (const g of guests) {
      try {
        await mailer.send(g.email, build(g), host.email)
        mailed++
      } catch (err) {
        console.error('[calls] a guest mail was not sent', { callId: rec.call.id, guestId: g.id, err })
        failed.push({ email: g.email, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { mailed, failed, sentFrom: mailer.sentFrom }
  }

  /** A planned meeting its organiser may change (move, call off): theirs, else refused. */
  async function organised(userId: string, id: string): Promise<CallRecord> {
    const rec = await visible(userId, id)
    if (rec.call.startedBy !== userId) throw new CallsError('forbidden', 'calls_err_organiser_only')
    return rec
  }

  async function mutate(id: string, change: (rec: CallRecord) => CallRecord): Promise<CallRecord> {
    const out = await d.store.mutate(id, change)
    if (!out) throw new CallsError('not_found', 'calls_err_call_not_found')
    if (!sameRecord(out.before, out.after)) {
      await noticeRing(out.before, out.after)
      await noticeWaiting(out.after)
      await afterChange(out.before, out.after)
    }
    return out.after
  }

  /** Stores an elapsed ring (or meeting) window, then the call as the person may see it. */
  async function visible(userId: string, id: string): Promise<CallRecord> {
    const rec = await d.store.get(id)
    if (!rec || !(await eligible(userId, rec) || (!isLive(rec.call.state) && joinedIt(rec, userId) && (await d.directory.role(userId))))) {
      throw new CallsError('not_found', 'calls_err_call_not_found')
    }
    return isLive(rec.call.state) && current(rec) !== rec ? mutate(id, (r) => current(r)) : rec
  }

  /**
   * The way the organiser's guest mail goes: their own mailbox, else company mail, else none (mail
   * not set up). `send` throws on a failure — a mailbox's refusal with its reason (surfaced per guest).
   */
  async function guestMailer(hostId: string): Promise<{ sentFrom: SentFrom; send: (to: string, mail: { subject: string; text: string; html: string }, replyTo: string) => Promise<void> }> {
    const box = await d.mail.ownMailbox(hostId)
    if (box) {
      return {
        sentFrom: 'mailbox',
        send: async (to, mail) => {
          const out = await d.mail.sendFromMailbox(hostId, { mailboxId: box.id, to: [{ name: null, address: to }], ...mail })
          if (!out.sent) throw new Error(`your mailbox ${box.address} did not send it: ${out.reason}`)
        },
      }
    }
    if (!(await d.mail.isConfigured())) return { sentFrom: null, send: async () => { throw new Error('calls: no mail way to send by') } }
    return { sentFrom: 'company', send: async (to, mail, replyTo) => void (await d.mail.send({ to, ...mail, replyTo })) }
  }

  /** Invite these guests: their rows (token hashes only), then one email each (when mail is set up). */
  async function inviteInto(
    rec: CallRecord,
    host: { id: string; name: string; email: string },
    emails: string[],
  ): Promise<{ guests: Guest[]; links: Map<string, string> }> {
    const at = now()
    const links = new Map<string, string>()
    // Read once, and only when a link of our own is made (an external meeting link needs no origin).
    let origin: string | null = null
    const guests: Guest[] = []
    for (const email of emails) {
      const { token, tokenHash } = newGuestToken()
      const id = newId()
      links.set(id, rec.call.externalUrl ?? guestJoinUrl((origin ??= await d.origin()), token))
      guests.push({ id, callId: rec.call.id, email, tokenHash, invitedBy: host.id, invitedAt: at, displayName: null, revokedAt: null })
    }
    return { guests, links }
  }

  async function sendInvitations(
    rec: CallRecord,
    host: { id: string; name: string; email: string },
    guests: Guest[],
    links: Map<string, string>,
    timeZone: string,
    opts: { rescheduled?: boolean } = {},
  ): Promise<{ invitations: GuestInvitation[]; mailConfigured: boolean; sentFrom: SentFrom }> {
    const mailer = await guestMailer(host.id)
    const mailConfigured = mailer.sentFrom !== null
    const companyName = await d.companyName()
    const locale = await d.companyLocale()
    const invitations: GuestInvitation[] = []
    for (const g of guests) {
      const url = links.get(g.id)!
      if (!mailConfigured) {
        invitations.push({ guestId: g.id, email: g.email, url, emailed: false, error: null })
        continue
      }
      const mail = invitationEmail({
        companyName,
        hostName: host.name,
        title: rec.call.title,
        ...guestSlot(rec.call),
        timeZone,
        url,
        external: rec.call.externalUrl !== null,
        rescheduled: opts.rescheduled === true,
      }, locale)
      try {
        await mailer.send(g.email, mail, host.email)
        invitations.push({ guestId: g.id, email: g.email, url, emailed: true, error: null })
      } catch (err) {
        console.error('[calls] a guest invitation was not sent', { callId: rec.call.id, guestId: g.id, err })
        invitations.push({ guestId: g.id, email: g.email, url, emailed: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { invitations, mailConfigured, sentFrom: mailer.sentFrom }
  }

  /** The host (whoever started the call), as a person of the company. */
  async function hostOf(userId: string): Promise<{ id: string; name: string; email: string }> {
    const person = (await peopleById()).get(userId)
    if (!person || !(await d.directory.role(userId))) throw new CallsError('forbidden', 'calls_err_invite_members_only')
    return { id: userId, name: displayName(person)!, email: person.email }
  }

  /** The guest a link belongs to, with their call; unknown links are not found. */
  async function guestByToken(token: string): Promise<{ rec: CallRecord; guest: Guest }> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw new CallsError('not_found', 'calls_err_link_invalid')
    const hash = hashGuestToken(token)
    const raw = await d.store.getByGuestTokenHash(hash)
    const guest = raw?.guests.find((g) => g.tokenHash === hash)
    if (!raw || !guest) throw new CallsError('not_found', 'calls_err_link_invalid')
    const rec = isLive(raw.call.state) && current(raw) !== raw ? await mutate(raw.call.id, (r) => current(r)) : raw
    return { rec, guest: rec.guests.find((g) => g.id === guest.id)! }
  }

  const GUEST_REFUSAL: Record<Exclude<GuestLinkStatus, 'ok'>, CallsError> = {
    too_early: new CallsError('conflict', 'calls_err_not_open_yet'),
    expired: new CallsError('conflict', 'calls_err_guest_link_expired'),
    over: new CallsError('conflict', 'calls_err_call_over'),
    revoked: new CallsError('forbidden', 'calls_err_guest_link_withdrawn'),
  }

  /** A guest's link that works right now (or the reason it does not). */
  async function usableGuest(token: string): Promise<{ rec: CallRecord; guest: Guest }> {
    const out = await guestByToken(token)
    const status = guestLinkStatus(out.rec, out.guest, now())
    if (status !== 'ok') throw GUEST_REFUSAL[status]
    return out
  }

  /** A chunk's shape: some audio, a duration the server can place on its clock. */
  function checkChunk(chunk: TranscriptChunk): void {
    if (!(chunk.bytes instanceof Uint8Array) || chunk.bytes.length === 0) throw new CallsError('invalid', 'calls_err_chunk_empty')
    if (chunk.bytes.length > MAX_CHUNK_BYTES) throw new CallsError('invalid', 'calls_err_chunk_too_large', { max: MAX_CHUNK_BYTES })
    if (!Number.isInteger(chunk.durationMs) || chunk.durationMs <= 0 || chunk.durationMs > MAX_CHUNK_MS) {
      throw new CallsError('invalid', 'calls_err_chunk_duration', { max: MAX_CHUNK_MS / 1000 })
    }
    const age = chunk.ageMs ?? 0
    if (!Number.isInteger(age) || age < 0 || age > MAX_CHUNK_AGE_MS) {
      throw new CallsError('invalid', 'calls_err_chunk_age', { max: MAX_CHUNK_AGE_MS / 3_600_000 })
    }
  }

  /** When the chunk's recording ended, on the server's clock. */
  const chunkEnd = (chunk: TranscriptChunk, receivedAt: Date) => new Date(receivedAt.getTime() - (chunk.ageMs ?? 0))

  /** When the chunk's recording started, on the server's clock. */
  const chunkStart = (chunk: TranscriptChunk, receivedAt: Date) => new Date(chunkEnd(chunk, receivedAt).getTime() - chunk.durationMs)

  /**
   * May this participant's microphone be transcribed? While the call is live
   * (or, for a chunk recorded while it was, up to LATE_CHUNK_MS after it ended),
   * the call-wide switch on, and their own switch on.
   */
  function transcribable(rec: CallRecord, participantId: string, startedAt: Date): void {
    if (!isLive(rec.call.state)) {
      const over = rec.call.endedAt
      const late = over !== null && startedAt.getTime() < over.getTime() && now().getTime() - over.getTime() <= LATE_CHUNK_MS
      if (!late) throw new CallsError('conflict', 'calls_err_call_over')
    }
    if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service')
    const p = rec.participants.find((x) => x.userId === participantId)
    if (!p || p.response !== 'accepted') throw new CallsError('conflict', 'calls_err_join_before_audio')
    if (rec.call.transcriptionOffBy !== null) throw new CallsError('conflict', 'calls_err_call_transcription_off')
    if (!p.transcribe) throw new CallsError('conflict', 'calls_err_my_transcription_off')
  }

  /**
   * The chunk's text, stored as one segment timed on the server's clock: it
   * ends when the recording ended (`receivedAt`, read before transcribing,
   * minus the chunk's age) and starts `durationMs` before. The audio is
   * passed on once and dropped.
   */
  async function transcribeInto(
    rec: CallRecord,
    speaker: { id: string; kind: 'member' | 'guest'; name: string; billedTo: string },
    chunk: TranscriptChunk,
    receivedAt: Date,
  ): Promise<{ segment: TranscriptSegmentDto | null }> {
    const text = (await d.speech({ userId: speaker.billedTo, audio: { bytes: chunk.bytes, format: chunk.format } })).trim()
    if (text === '') return { segment: null }
    const endedAt = chunkEnd(chunk, receivedAt)
    const segment = await d.transcripts.add({
      callId: rec.call.id,
      speakerId: speaker.id,
      speakerKind: speaker.kind,
      speakerName: speaker.name.slice(0, 200),
      startedAt: chunkStart(chunk, receivedAt),
      endedAt,
      text: text.slice(0, MAX_SEGMENT_TEXT),
    })
    // Fire-and-log: ticking the agenda from the transcript never fails the chunk itself.
    if (pointsToCheck(rec.call.agenda).length > 0) {
      checkAgenda(rec.call.id).catch((err) => console.error('[calls] checking the agenda against the transcript failed', { callId: rec.call.id, err }))
    }
    return { segment: segmentDto(segment) }
  }

  /** When each call's agenda was last checked against its transcript (this process). */
  const agendaChecked = new Map<string, number>()
  /** Agenda checks running now (one per call at a time). */
  const agendaChecking = new Set<string>()

  /**
   * Wish round 12-10: after new speech, Clef reads what was said (and written in
   * the chat) since the earliest open point started and decides per open point
   * whether it is done; "done" ticks it (agenda.ts tickPoint: never a point a
   * person reopened). At most once per AGENDA_CHECK_GAP_MS per call.
   */
  async function checkAgenda(callId: string): Promise<void> {
    const t = now().getTime()
    if (agendaChecking.has(callId) || t - (agendaChecked.get(callId) ?? 0) < AGENDA_CHECK_GAP_MS) return
    agendaChecking.add(callId)
    agendaChecked.set(callId, t)
    try {
      const rec = await d.store.get(callId)
      if (!rec || !isLive(rec.call.state)) return
      const open = pointsToCheck(rec.call.agenda)
      if (open.length === 0) return
      const since = Math.min(...open.map((p) => Date.parse(p.startedAt!)))
      const said = (await d.transcripts.list(callId)).filter((x) => x.endedAt.getTime() >= since)
      const written = chatTurns(await d.chat.list(callId)).filter((x) => x.startedAt.getTime() >= since)
      const lines = [
        ...said.map((x) => ({ at: x.startedAt.getTime(), line: `${x.speakerName}: ${x.text}` })),
        ...written.map((x) => ({ at: x.startedAt.getTime(), line: `${x.speakerName} (chat): ${x.text}` })),
      ]
        .sort((a, b) => a.at - b.at)
        .map((x) => x.line)
      if (lines.length === 0) return
      const transcript = lines.join('\n').slice(-AGENDA_CHECK_CHARS)
      const titles = rec.call.agenda.map((p) => p.title)
      const items = open.map((p) => ({ callId, pointId: p.id, point: p.title, agenda: titles, transcript }))
      const answers = await d.agendaJudge({ requestedBy: rec.call.startedBy, items })
      if (answers.length !== items.length) throw new Error(`calls: the agenda judge answered ${answers.length} of ${items.length} points`)
      const done = open.filter((_p, n) => answers[n] === 'done')
      if (done.length === 0) return
      await mutate(callId, (r) =>
        done.reduce((acc, p) => (acc.call.agenda.some((x) => x.id === p.id) ? tickPoint(acc, p.id, true, AGENDA_BY_DECISION, now()) : acc), r),
      )
    } finally {
      agendaChecking.delete(callId)
    }
  }

  /** The agenda's actions, a member's or a guest's: only while the call is not over. */
  async function agendaAct(rec: CallRecord, change: (r: CallRecord) => CallRecord, viewer: { userId: string } | 'guest'): Promise<CallDto> {
    if (!isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_call_over')
    const forGuest = viewer === 'guest'
    return dto(await mutate(rec.call.id, change), await peopleFor(forGuest ? null : viewer.userId), { forGuest })
  }

  async function act(userId: string, id: string, transition: (rec: CallRecord, userId: string, at: Date) => CallRecord) {
    await visible(userId, id)
    const after = await mutate(id, (r) => transition(r, userId, now()))
    return dto(after, await peopleFor(userId))
  }

  async function startMeeting(actor: Actor, input: StartInput): Promise<CallDto> {
    if (input.contextId) throw new CallsError('invalid', 'calls_err_meeting_no_conversation')
    const starter = actor.kind === 'user' ? actor.userId : actor.id
    const invitees = [...new Set(input.userIds ?? [])].filter((u) => u !== starter)
    if (invitees.length === 0) throw new CallsError('invalid', 'calls_err_invite_one_person')
    if (invitees.length > MAX_MEETING_INVITEES) throw new CallsError('invalid', 'calls_err_too_many_invitees', { max: MAX_MEETING_INVITEES })
    const people = await peopleById()
    const unknown: string[] = []
    for (const u of invitees) if (!people.has(u) || !(await d.directory.role(u))) unknown.push(u)
    if (unknown.length > 0) throw new CallsError('invalid', 'calls_err_unknown_people', { ids: unknown.join(', ') })
    const typed = (input.title ?? '').trim()
    if (typed.length > MAX_TITLE) throw new CallsError('invalid', 'calls_err_title_too_long', { max: MAX_TITLE })
    // The derived title names the invitees as the starter is shown them: everyone in the call reads it.
    const shown = await peopleFor(starter)
    const title =
      typed ||
      callsErrorMessages
        .t('calls_text_meeting_with', await d.companyLocale(), { names: invitees.map((u) => displayName(shown.get(u))).join(', ') })
        .slice(0, MAX_TITLE)
    const id = newId()
    const rec = newCall({
      id,
      roomName: `ee-call-${id}`,
      contextKind: 'meeting',
      contextId: null,
      title,
      startedBy: starter,
      startedByParticipant: actor.kind === 'user',
      invitees,
      now: now(),
    })
    const res = await d.store.insert(rec)
    if (!res.ok) throw new Error(`calls: a meeting insert was refused as a context clash (${id})`)
    await noticeRing(null, rec, people)
    return dto(rec, shown)
  }

  async function startInConversation(userId: string, kind: 'dm' | 'channel', input: StartInput): Promise<CallDto> {
    if ((input.userIds ?? []).length > 0 || input.title) {
      throw new CallsError('invalid', 'calls_err_dm_rings_members')
    }
    const contextId = input.contextId
    if (!contextId) throw new CallsError('invalid', 'calls_err_which_conversation')
    const ctx = await d.contexts.open(userId, kind, contextId)
    if (!ctx) throw new CallsError('not_found', 'calls_err_conversation_not_found')
    const others = [...new Set(ctx.memberIds)].filter((u) => u !== userId)
    if (others.length === 0) throw new CallsError('invalid', 'calls_err_nobody_to_call')
    // Both people calling each other at once: the second start answers the first call.
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = await d.store.liveForContext(kind, contextId)
      if (existing) return api.accept(userId, existing.call.id)
      const id = newId()
      const rec = newCall({
        id,
        roomName: `ee-call-${id}`,
        contextKind: kind,
        contextId,
        title: ctx.title.slice(0, MAX_TITLE),
        startedBy: userId,
        startedByParticipant: true,
        invitees: others,
        now: now(),
      })
      const res = await d.store.insert(rec)
      if (res.ok) {
        await noticeRing(null, rec)
        return dto(rec, await peopleFor(userId))
      }
      if (res.existing) return api.accept(userId, res.existing.call.id)
    }
    throw new CallsError('conflict', 'calls_err_call_starting')
  }

  const api = {
    async start(actor: Actor, input: StartInput): Promise<CallDto> {
      d.livekit() // fail loud before ringing anyone: nobody could join
      if (!(CALL_CONTEXT_KINDS as readonly string[]).includes(input.contextKind)) {
        throw new CallsError('invalid', 'calls_err_context_kind')
      }
      if (actor.kind === 'user' && !(await d.directory.role(actor.userId))) {
        throw new CallsError('forbidden', 'calls_err_start_members_only')
      }
      if (input.contextKind === 'meeting') return startMeeting(actor, input)
      if (actor.kind === 'agent') {
        throw new CallsError('forbidden', 'calls_err_agent_meetings_only')
      }
      return startInConversation(actor.userId, input.contextKind, input)
    },

    accept: (userId: string, id: string) => act(userId, id, accept),
    decline: (userId: string, id: string) => act(userId, id, decline),
    hangup: (userId: string, id: string) => act(userId, id, hangup),

    /** calls.end: over for everyone. Only whoever started the call may. */
    async end(actor: Actor, id: string): Promise<CallDto> {
      const rec = await d.store.get(id)
      if (!rec) throw new CallsError('not_found', 'calls_err_call_not_found')
      if (actor.kind === 'agent') {
        if (rec.call.startedBy !== actor.id) throw new CallsError('not_found', 'calls_err_call_not_found')
      } else {
        if (!(await eligible(actor.userId, rec))) throw new CallsError('not_found', 'calls_err_call_not_found')
        if (rec.call.startedBy !== actor.userId) {
          throw new CallsError('forbidden', 'calls_err_end_only_starter')
        }
      }
      return dto(await mutate(id, (r) => forceEnd(r, now())), await peopleFor(actor.kind === 'user' ? actor.userId : actor.id))
    },

    /** A LiveKit join token for this one room — people who accepted only. */
    async token(userId: string, id: string): Promise<CallTokenDto> {
      const cfg = d.livekit()
      const rec = await visible(userId, id)
      if (!isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_call_over')
      if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service_at', { url: rec.call.externalUrl })
      const p = rec.participants.find((x) => x.userId === userId)
      if (!p || p.response !== 'accepted') throw new CallsError('conflict', 'calls_err_accept_first')
      // LiveKit shows this name to everyone in the room: named as no one in particular is shown it (privacy mode).
      const person = (await peopleFor(null)).get(userId)
      const name = displayName(person)
      if (!name) throw new CallsError('not_found', 'calls_err_call_not_found')
      const t = await mintRoomToken(cfg, { room: rec.call.roomName, identity: userId, name })
      const [settings, role] = await Promise.all([d.settings.get(), d.directory.role(userId)])
      return {
        url: cfg.url,
        room: rec.call.roomName,
        identity: userId,
        token: t.token,
        expiresAt: t.expiresAt.toISOString(),
        noiseSuppression: settings.noiseSuppression,
        moderator: isAdmin(role),
      }
    },

    async get(userId: string, id: string): Promise<CallDto> {
      return dto(await visible(userId, id), await peopleFor(userId))
    },

    /** A person's calls (newest first); the agent's: the meetings it started. */
    async list(actor: Actor, limit = LIST_LIMIT, opts: { includeCancelled?: boolean } = {}): Promise<CallDto[]> {
      const n = Math.min(Math.max(limit, 1), 200)
      const people = await peopleFor(actor.kind === 'user' ? actor.userId : actor.id)
      // A meeting called off (calls.cancel, wish 20c4a0ab) is gone from the list unless asked for.
      const shown = (r: CallRecord) => opts.includeCancelled === true || r.call.state !== 'cancelled'
      if (actor.kind === 'agent') return (await d.store.listStartedBy(actor.id, n)).filter(shown).map((r) => dto(r, people))
      const out: CallDto[] = []
      // History is the calls I was in: one I joined stays mine even when the conversation's access
      // changed since (round 12-10 — calls with outside people dropped out of the list).
      for (const r of await d.store.listForUser(actor.userId, n)) if (shown(r) && (await d.directory.role(actor.userId)) && (joinedIt(r, actor.userId) || (await eligible(actor.userId, r)))) out.push(dto(r, people))
      return out
    },

    /** When the person last looked at their missed calls; null: never. */
    async missedSeenAt(userId: string): Promise<string | null> {
      return iso(await d.missedSeen.get(userId))
    },

    /**
     * Wish 59c52197: the person looked at their missed calls (the /calls page): every call they missed
     * up to now is seen, and the sidebar's number leaves it out. With nothing new among their newest
     * calls nothing is stored and no tab is told.
     */
    async markMissedSeen(userId: string): Promise<{ missedSeenAt: string | null }> {
      const [before, recent] = await Promise.all([d.missedSeen.get(userId), d.store.listForUser(userId, LIST_LIMIT)])
      const over = (r: CallRecord) => (r.call.endedAt ?? r.call.startedAt).getTime()
      const fresh = recent
        .filter((r) => missedBy(r, userId) && (before === null || over(r) > before.getTime()))
        .sort((a, b) => over(b) - over(a))
      if (fresh.length === 0) return { missedSeenAt: iso(before) }
      const at = now()
      await d.missedSeen.set(userId, at)
      await d.ring
        .missedSeen({ userId, callId: fresh[0].call.id })
        .catch((err: unknown) => console.error('[calls] telling the open tabs about seen missed calls failed', err))
      return { missedSeenAt: at.toISOString() }
    },

    /** The person's view of a call for the live stream, or null when it is none of their business. */
    async viewFor(userId: string, rec: CallRecord, people?: Map<string, CallPerson>): Promise<CallView | null> {
      if (!rec.participants.some((p) => p.userId === userId)) return null
      if (!(await eligible(userId, rec))) return null
      return { call: dto(rec, people ?? (await peopleFor(userId))), ringing: isRinging(current(rec), userId, now()) }
    },

    /** Ringing/active calls of this person (the stream's snapshot on connect). */
    async liveViews(userId: string): Promise<CallView[]> {
      const people = await peopleFor(userId)
      const out: CallView[] = []
      for (const r of await d.store.liveForUser(userId)) {
        if (!isLive(current(r).call.state)) continue
        const v = await api.viewFor(userId, r, people)
        if (v) out.push(v)
      }
      return out
    },

    load: (id: string) => d.store.get(id),

    /**
     * A windowed meeting from the New call dialog: colleagues and/or guests
     * (by email), now or booked, with a duration, optionally on another
     * provider. Each guest gets a personal link (returned once, to copy) and,
     * when company mail is set up, an invitation email.
     */
    async schedule(actor: Actor, input: ScheduleInput): Promise<ScheduleResult> {
      if (actor.kind !== 'user') throw new CallsError('forbidden', 'calls_err_person_schedules_guests')
      const externalUrl = input.externalUrl === undefined || input.externalUrl === null || input.externalUrl === '' ? null : parseExternalUrl(input.externalUrl)
      if (!externalUrl) d.livekit() // fail loud before inviting anyone: nobody could join
      const host = await hostOf(actor.userId)
      const timeZone = parseTimeZone(input.timeZone)
      const emails = input.guests === undefined ? [] : parseGuestEmails(input.guests)
      const window = scheduleOf({ startsAt: input.startsAt ?? null, durationMinutes: input.durationMinutes ?? null }, now())
      const people = await peopleById()
      const invitees = [...new Set(input.userIds ?? [])].filter((u) => u !== host.id)
      if (invitees.length > MAX_MEETING_INVITEES) throw new CallsError('invalid', 'calls_err_too_many_invitees', { max: MAX_MEETING_INVITEES })
      const unknown: string[] = []
      for (const u of invitees) if (!people.has(u) || !(await d.directory.role(u))) unknown.push(u)
      if (unknown.length > 0) throw new CallsError('invalid', 'calls_err_unknown_people', { ids: unknown.join(', ') })
      const alone = invitees.length === 0 && emails.length === 0
      if (alone) {
        if (!input.inviteLater) throw new CallsError('invalid', 'calls_err_invite_one_guest')
        if (externalUrl || input.startsAt) throw new CallsError('invalid', 'calls_err_nobody_invited_now')
      }
      const typed = (input.title ?? '').trim()
      if (typed.length > MAX_TITLE) throw new CallsError('invalid', 'calls_err_title_too_long', { max: MAX_TITLE })
      const notes = (input.notes ?? '').trim()
      if (notes.length > MAX_NOTES) throw new CallsError('invalid', 'calls_err_notes_too_long', { max: MAX_NOTES })
      // The derived title names the invitees as the host is shown them: everyone in the call reads it.
      const shown = await peopleFor(host.id)
      const names = [...invitees.map((u) => displayName(shown.get(u))!), ...emails]
      const locale = await d.companyLocale()
      const title =
        typed ||
        (alone
          ? callsErrorMessages.t('calls_text_call_title', locale)
          : callsErrorMessages.t('calls_text_meeting_with', locale, { names: names.join(', ') }).slice(0, MAX_TITLE))
      const id = newId()
      const base = newCall({
        id,
        roomName: `ee-call-${id}`,
        contextKind: 'meeting',
        contextId: null,
        title,
        startedBy: host.id,
        startedByParticipant: true,
        invitees,
        now: now(),
        window,
        externalUrl,
      })
      const agendaIn = input.agenda === undefined || input.agenda === null ? [] : parseAgenda(input.agenda)
      const withAgenda = setAgenda(base, agendaIn, newId)
      const { guests, links } = await inviteInto(withAgenda, host, emails)
      const rec = addGuests(withAgenda, guests, now())
      const res = await d.store.insert(rec)
      if (!res.ok) throw new Error(`calls: a meeting insert was refused as a context clash (${id})`)
      await noticeRing(null, rec)
      // Wish 82d4a652: each colleague added is told (a call that rings for them now already did).
      const rung = new Set(ringsFor(rec, now()))
      await noticeMeeting('added', rec, host.id, invitees.filter((u) => !rung.has(u)))
      const sent = await sendInvitations(rec, host, guests, links, timeZone)
      const calendar = input.fromCalendarEvent
        ? undefined
        : await placeInCalendar(host.id, {
            callId: id,
            title,
            startsAt: window.start,
            endsAt: window.end,
            timeZone,
            memberIds: invitees,
            notes: notes || null,
          })
      return { call: dto(rec, shown), ...sent, ...(calendar ? { calendar } : {}) }
    },

    /**
     * Invite more guests (an address already invited is skipped): to a booked
     * meeting, its host; to a call that rings (a 1:1/DM, a channel, an instant
     * call; wish 698d3cd3), anyone in it — the guest joins the live call.
     */
    async inviteGuests(userId: string, id: string, input: { guests: unknown; timeZone: unknown }): Promise<ScheduleResult> {
      const rec = await visible(userId, id)
      if (isWindowed(rec)) {
        if (rec.call.startedBy !== userId) throw new CallsError('forbidden', 'calls_err_organiser_invites')
      } else {
        if (!isLive(current(rec).call.state)) throw new CallsError('conflict', 'calls_err_call_over')
        const p = rec.participants.find((x) => x.userId === userId)
        if (!p || p.response !== 'accepted') throw new CallsError('forbidden', 'calls_err_join_before_invite')
      }
      const host = await hostOf(userId)
      const timeZone = parseTimeZone(input.timeZone)
      const emails = parseGuestEmails(input.guests).filter((e) => !rec.guests.some((g) => g.email === e && !g.revokedAt))
      const { guests, links } = await inviteInto(rec, host, emails)
      if (rec.guests.length + guests.length > 50) throw new CallsError('invalid', 'calls_err_guest_links_max', { max: 50 })
      const after = guests.length > 0 ? await mutate(id, (r) => addGuests(r, guests, now())) : rec
      const sent = await sendInvitations(after, host, guests, links, timeZone)
      return { call: dto(after, await peopleFor(userId)), ...sent }
    },

    /**
     * Wish 521aa770: someone in a live call rings colleagues into it with one click (members of the
     * company, in the conversation or not). Each rings now; someone already in or ringing is left as
     * they are. A call on another service has no room here to ring into.
     */
    async inviteMembers(userId: string, id: string, rawUserIds: unknown): Promise<CallDto> {
      const ids = parseMemberIds(rawUserIds)
      const rec = await visible(userId, id)
      if (!isLive(current(rec).call.state)) throw new CallsError('conflict', 'calls_err_call_over')
      if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service_at', { url: rec.call.externalUrl })
      const me = rec.participants.find((x) => x.userId === userId)
      if (!me || me.response !== 'accepted') throw new CallsError('forbidden', 'calls_err_join_before_adding')
      const roles = await Promise.all(ids.map((u) => d.directory.role(u)))
      const unknown = ids.filter((_, i) => roles[i] === null)
      if (unknown.length > 0) throw new CallsError('invalid', 'calls_err_unknown_people', { ids: unknown.join(', ') })
      const after = await mutate(id, (r) => addMembers(r, ids, now()))
      return dto(after, await peopleFor(userId))
    },

    /**
     * Wish 94e80c70 / db060e0b: mutes someone's microphone in a live call (LiveKit's server mute;
     * only they can unmute). Anyone may mute themselves; muting someone else is for admins.
     */
    async muteParticipant(userId: string, id: string, identity: string): Promise<{ muted: string }> {
      const rec = await visible(userId, id)
      if (!isLive(current(rec).call.state)) throw new CallsError('conflict', 'calls_err_call_over')
      if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service_at', { url: rec.call.externalUrl })
      if (identity !== userId && !isAdmin(await d.directory.role(userId))) throw new CallsError('forbidden', 'calls_err_mute_admins_only')
      const target = rec.participants.find((p) => p.userId === identity)
      if (!target || !inRoom(target)) throw new CallsError('not_found', 'calls_err_not_in_call')
      await d.rooms.muteMicrophone(rec.call.roomName, identity)
      return { muted: identity }
    },

    /** The company's call settings (members read them; every join token carries them). */
    async settings(userId: string): Promise<CallSettings> {
      if (!(await d.directory.role(userId))) throw new CallsError('forbidden', 'calls_err_settings_members_only')
      return d.settings.get()
    },

    /** Wish 94e80c70: an admin switches noise suppression for everyone's microphone (the next join and restart use it). */
    async setNoiseSuppression(userId: string, on: unknown): Promise<CallSettings> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      if (!isAdmin(await d.directory.role(userId))) throw new CallsError('forbidden', 'calls_err_settings_admins_only')
      return d.settings.setNoiseSuppression(on, userId)
    },

    /** The host (or whoever invited that guest) takes a guest's link back; a guest in the room is removed from it. */
    async revokeGuest(userId: string, id: string, guestId: string): Promise<CallDto> {
      const rec = await visible(userId, id)
      const guest = rec.guests.find((g) => g.id === guestId)
      if (rec.call.startedBy !== userId && guest?.invitedBy !== userId) throw new CallsError('forbidden', 'calls_err_remove_guest_only')
      if (!guest) throw new CallsError('not_found', 'calls_err_guest_not_found')
      const after = await mutate(id, (r) => revokeGuest(r, guestId, now()))
      const p = after.participants.find((x) => x.userId === guestIdentity(guestId))
      if (p && inRoom(p) && !after.call.externalUrl) await d.rooms.removeParticipant(after.call.roomName, guestIdentity(guestId))
      return dto(after, await peopleFor(userId))
    },

    /**
     * calls.cancel (wish 20c4a0ab): the organiser calls off a planned meeting nobody joined yet. It
     * leaves every upcoming list (and calls.list unless asked for); invited colleagues get a
     * notification, guests a mail. A meeting that already started or is over: conflict.
     */
    async cancel(
      userId: string,
      id: string,
    ): Promise<{ call: CallDto; guestsMailed: number; guestsNotMailed: Array<{ email: string; error: string }>; sentFrom: SentFrom }> {
      const rec = await organised(userId, id)
      const host = await hostOf(userId)
      const after = await mutate(id, (r) => cancelMeeting(r, now()))
      await noticeMeeting('cancelled', after, userId)
      const timeZone = await d.zoneOf(userId)
      const companyName = await d.companyName()
      const locale = await d.companyLocale()
      const slot = guestSlot(rec.call)
      const mails = await mailGuests(after, host, () =>
        cancellationEmail({ companyName, hostName: host.name, title: after.call.title, start: slot.start, end: slot.end, timeZone }, locale),
      )
      return { call: dto(after, await peopleFor(userId)), guestsMailed: mails.mailed, guestsNotMailed: mails.failed, sentFrom: mails.sentFrom }
    },

    /**
     * calls.reschedule: the organiser moves a planned meeting to a new slot. Room, people, guests and
     * agenda stay; each guest gets the invitation again with the new time and a new personal link
     * (the old one stops working: only its hash was kept), each invited colleague a notification.
     */
    async reschedule(
      userId: string,
      id: string,
      input: { startsAt: Date; durationMinutes: number; timeZone: unknown },
    ): Promise<{ call: CallDto; invitations: GuestInvitation[]; mailConfigured: boolean; sentFrom: SentFrom }> {
      const before = await organised(userId, id)
      const host = await hostOf(userId)
      const timeZone = parseTimeZone(input.timeZone)
      const window = scheduleOf({ startsAt: input.startsAt, durationMinutes: input.durationMinutes }, now())
      // New links for every guest whose link still works (an external meeting's link is the provider's).
      const tokens = new Map<string, string>()
      const hashes = new Map<string, string>()
      for (const g of before.guests) {
        if (g.revokedAt) continue
        const t = newGuestToken()
        tokens.set(g.id, t.token)
        hashes.set(g.id, t.tokenHash)
      }
      const after = await mutate(id, (r) => reissueGuestLinks(rescheduleMeeting(r, window), hashes))
      await noticeMeeting('moved', after, userId)
      const links = new Map<string, string>()
      let origin: string | null = null
      for (const [guestId, token] of tokens) links.set(guestId, after.call.externalUrl ?? guestJoinUrl((origin ??= await d.origin()), token))
      const live = after.guests.filter((g) => tokens.has(g.id))
      const sent = await sendInvitations(after, host, live, links, timeZone, { rescheduled: true })
      return { call: dto(after, await peopleFor(userId)), ...sent }
    },

    /** What the public guest page shows for a link (unknown links: not_found). */
    async guestView(token: string): Promise<GuestPageView> {
      const { rec, guest } = await guestByToken(token)
      const status = guestLinkStatus(rec, guest, now())
      const { opensAt, closesAt } = guestWindow(rec.call)
      const people = await peopleFor(null)
      return {
        status,
        title: rec.call.title,
        hostName: displayName(people.get(rec.call.startedBy)) ?? callsErrorMessages.t('calls_text_your_host', await d.companyLocale()),
        companyName: await d.companyName(),
        scheduledStart: guestSlot(rec.call).start.toISOString(),
        scheduledEnd: guestSlot(rec.call).end.toISOString(),
        onNow: guestSlot(rec.call).onNow,
        opensAt: opensAt.toISOString(),
        closesAt: closesAt.toISOString(),
        name: guest.displayName,
        identity: guestIdentity(guest.id),
      }
    },

    /** A guest joins with a display name: a LiveKit token for this one room (guest grants, inside the window only). */
    async guestJoin(token: string, rawName: unknown): Promise<GuestJoinDto> {
      const name = parseGuestName(rawName)
      const { rec, guest } = await usableGuest(token)
      if (rec.call.externalUrl) throw new CallsError('conflict', 'calls_err_other_service_at', { url: rec.call.externalUrl })
      const cfg = d.livekit()
      const after = await mutate(rec.call.id, (r) => nameGuest(r, guest.id, name))
      const identity = guestIdentity(guest.id)
      const t = await mintGuestToken(cfg, { room: after.call.roomName, identity, name, notAfter: guestWindow(after.call).closesAt, now: now() })
      return {
        identity,
        call: dto(after, await peopleFor(null), { forGuest: true }),
        token: {
          url: cfg.url,
          room: after.call.roomName,
          identity,
          token: t.token,
          expiresAt: t.expiresAt.toISOString(),
          noiseSuppression: (await d.settings.get()).noiseSuppression,
          moderator: false,
        },
      }
    },

    /** The call as the guest sees it (no one's email). A revoked or unknown link: not found. */
    async guestCall(token: string): Promise<CallDto> {
      const { rec, guest } = await guestByToken(token)
      if (guest.revokedAt) throw GUEST_REFUSAL.revoked
      return dto(rec, await peopleFor(null), { forGuest: true })
    },

    /** The guest's hang-up button: they leave the room (the meeting stays open). */
    async guestLeave(token: string): Promise<CallDto> {
      const { rec, guest } = await guestByToken(token)
      const after = await mutate(rec.call.id, (r) => hangup(r, guestIdentity(guest.id), now()))
      return dto(after, await peopleFor(null), { forGuest: true })
    },

    /** One ~30 s chunk of my own microphone → one segment of the call's transcript (null: no speech). */
    async transcribeChunk(userId: string, id: string, chunk: TranscriptChunk): Promise<{ segment: TranscriptSegmentDto | null }> {
      const receivedAt = now()
      checkChunk(chunk)
      const rec = await visible(userId, id)
      transcribable(rec, userId, chunkStart(chunk, receivedAt))
      const name = displayName((await peopleById()).get(userId))
      if (!name) throw new CallsError('not_found', 'calls_err_call_not_found')
      return transcribeInto(rec, { id: userId, kind: 'member', name, billedTo: userId }, chunk, receivedAt)
    },

    /** A guest's chunk (their link is the proof). Billed to whoever set up the meeting. */
    async guestTranscribeChunk(token: string, chunk: TranscriptChunk): Promise<{ segment: TranscriptSegmentDto | null }> {
      const receivedAt = now()
      checkChunk(chunk)
      const { rec, guest } = await usableGuest(token)
      const identity = guestIdentity(guest.id)
      transcribable(rec, identity, chunkStart(chunk, receivedAt))
      if (!guest.displayName) throw new CallsError('conflict', 'calls_err_join_before_audio')
      return transcribeInto(rec, { id: identity, kind: 'guest', name: guest.displayName, billedTo: rec.call.startedBy }, chunk, receivedAt)
    },

    /** I turn the transcription of my own microphone on or off (everyone in the call sees it). */
    async setTranscription(userId: string, id: string, on: boolean): Promise<CallDto> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      await visible(userId, id)
      return dto(await mutate(id, (r) => setTranscribe(r, userId, on)), await peopleFor(userId))
    },

    async guestSetTranscription(token: string, on: boolean): Promise<CallDto> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      const { rec, guest } = await usableGuest(token)
      const after = await mutate(rec.call.id, (r) => setTranscribe(r, guestIdentity(guest.id), on))
      return dto(after, await peopleFor(null), { forGuest: true })
    },

    /**
     * The call-wide switch (wish b9b5527f): anyone in the live call turns the
     * transcription of the whole call off (no microphone is transcribed,
     * whatever each person's own switch says) or back on. Everyone in the call
     * sees it is off, and who turned it off.
     */
    async setCallTranscription(userId: string, id: string, on: boolean): Promise<CallDto> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      await visible(userId, id)
      return dto(await mutate(id, (r) => setCallTranscription(r, userId, on)), await peopleFor(userId))
    },

    async guestSetCallTranscription(token: string, on: boolean): Promise<CallDto> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      const { rec, guest } = await usableGuest(token)
      const after = await mutate(rec.call.id, (r) => setCallTranscription(r, guestIdentity(guest.id), on))
      return dto(after, await peopleFor(null), { forGuest: true })
    },

    /**
     * Delete a call's transcript afterwards (wish 872c5e3e), for everyone:
     * whoever may read it (a company member who was in the call), once the
     * call is over. Only what was said goes; the call's chat stays.
     */
    async deleteTranscript(userId: string, id: string): Promise<{ deleted: number }> {
      const rec = current(await visible(userId, id))
      const p = rec.participants.find((x) => x.userId === userId)
      if (!p || p.joinedAt === null) throw new CallsError('forbidden', 'calls_err_transcript_delete_participants')
      if (isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_transcript_delete_live')
      return { deleted: await d.transcripts.deleteForCall(id) }
    },

    /**
     * The call's transcript, merged by time — for people who were in the call
     * (joined it at least once). Someone who may see the call but never joined
     * is refused; anyone else does not see the call at all.
     */
    async transcript(userId: string, id: string): Promise<CallTranscriptDto> {
      const rec = await visible(userId, id)
      const p = rec.participants.find((x) => x.userId === userId)
      if (!p || p.joinedAt === null) throw new CallsError('forbidden', 'calls_err_transcript_read_participants')
      const segments = await d.transcripts.list(id)
      const s = await shownTo(userId)
      return {
        call: dto(rec, s.people),
        segments: shownSegments(s, segments).map(segmentDto),
        chat: await chatDtos(shownChat(s, await allChat(id))),
      }
    },

    /**
     * Transcript segments plus chat lines per call for my call list — only
     * calls I was in (the ones whose transcript, with its chat, I may read).
     */
    async transcriptCounts(userId: string, calls: CallDto[]): Promise<Record<string, number>> {
      const mine = calls.filter((c) => c.participants.some((p) => p.userId === userId && p.joinedAt !== null)).map((c) => c.id)
      const counts = await d.transcripts.countByCall(mine)
      for (const [callId, n] of await d.chat.countByCall(mine)) counts.set(callId, (counts.get(callId) ?? 0) + n)
      return Object.fromEntries(counts)
    },

    /** I write a line in the chat of the live call I am in (everyone in it reads it). */
    async postChat(userId: string, id: string, rawBody: unknown): Promise<CallChatMessageDto> {
      const body = parseChatBody(rawBody)
      const rec = await visible(userId, id)
      inTheCall(rec, userId)
      chatHere(rec)
      const name = displayName((await peopleById()).get(userId))
      if (!name) throw new CallsError('not_found', 'calls_err_call_not_found')
      const line = await d.chat.add({
        callId: id,
        authorId: userId,
        authorKind: 'member',
        authorName: name.slice(0, 200),
        body,
        createdAt: now(),
      })
      return (await chatDtos([line]))[0]!
    },

    /** I paste an image in the chat of the live call I am in (wish 4fbf9991): a line of its own. */
    async postChatImage(
      userId: string,
      id: string,
      file: ChatImageUpload,
    ): Promise<CallChatMessageDto> {
      const rec = await visible(userId, id)
      inTheCall(rec, userId)
      chatHere(rec)
      const name = displayName((await peopleById()).get(userId))
      if (!name) throw new CallsError('not_found', 'calls_err_call_not_found')
      return addImageLine(id, { id: userId, kind: 'member', name: name.slice(0, 200) }, file)
    },

    /** An image of the call's chat, for whoever reads that chat. */
    async chatImage(
      userId: string,
      id: string,
      imageId: string,
    ): Promise<{ mime: string; bytes: Uint8Array }> {
      const rec = await visible(userId, id)
      if (!readsChat(rec, userId)) throw new CallsError('not_found', 'calls_err_image_not_found')
      return imageOf(id, imageId)
    },

    /** The call's chat (arrival order, after `since`): for people in the call now or who were in it. */
    async chat(userId: string, id: string, since?: unknown): Promise<CallChatPage> {
      const after = chatSince(since)
      const rec = await visible(userId, id)
      if (!readsChat(rec, userId)) throw new CallsError('forbidden', 'calls_err_chat_participants')
      return chatPage(id, after, userId)
    },

    /** A guest writes in the chat — as their guest name, only while they are in the room. */
    async guestPostChat(token: string, rawBody: unknown): Promise<CallChatMessageDto> {
      const body = parseChatBody(rawBody)
      const { rec, guest } = await chattingGuest(token)
      const identity = guestIdentity(guest.id)
      const p = rec.participants.find((x) => x.userId === identity)
      if (!p || !inRoom(p))
        throw new CallsError('conflict', 'calls_err_join_before_chat')
      const line = await d.chat.add({
        callId: rec.call.id,
        authorId: identity,
        authorKind: 'guest',
        authorName: guest.displayName,
        body,
        createdAt: now(),
      })
      return (await chatDtos([line]))[0]!
    },

    /** The guest pastes an image (wish 4fbf9991) — only while they are in the room. */
    async guestPostChatImage(token: string, file: ChatImageUpload): Promise<CallChatMessageDto> {
      const { rec, guest } = await chattingGuest(token)
      const identity = guestIdentity(guest.id)
      const p = rec.participants.find((x) => x.userId === identity)
      if (!p || !inRoom(p))
        throw new CallsError('conflict', 'calls_err_join_before_chat')
      return addImageLine(
        rec.call.id,
        { id: identity, kind: 'guest', name: guest.displayName },
        file,
      )
    },

    /** An image of the chat, as the guest reads it (while their link works). */
    async guestChatImage(
      token: string,
      imageId: string,
    ): Promise<{ mime: string; bytes: Uint8Array }> {
      const { rec } = await chattingGuest(token)
      return imageOf(rec.call.id, imageId)
    },

    /** The chat as a guest reads it: while their link works, once they joined with a name. */
    async guestChat(token: string, since?: unknown): Promise<CallChatPage> {
      const after = chatSince(since)
      const { rec } = await chattingGuest(token)
      return chatPage(rec.call.id, after, null)
    },

    /** One chat line by its seq, no access check — for the live stream, which checks each reader (canReadChat). */
    chatMessage: async (seq: number): Promise<{ callId: string; message: CallChatMessageDto } | null> => {
      const m = await d.chat.get(seq)
      return m ? { callId: m.callId, message: (await chatDtos([m]))[0]! } : null
    },

    /** A line from chatMessage as this reader is shown it: its author named as the directory shows them (privacy mode). */
    async chatLineFor(viewerId: string, message: CallChatMessageDto): Promise<CallChatMessageDto> {
      const s = await shownTo(viewerId)
      return s.view.on ? { ...message, authorName: shownName(s, message.authorId, message.authorKind, message.authorName) } : message
    },

    /** May this person read this call's chat on the live stream? (Guests read through their link, never the stream.) */
    async canReadChat(userId: string, rec: CallRecord): Promise<boolean> {
      if (!readsChat(rec, userId)) return false
      return eligible(userId, rec)
    },

    /**
     * A call's segments merged by time; with `since` (a seq), only what
     * arrived after it — for a reader that follows a call live (the Company
     * Brain listening in, a follow-up). NO access check: it is for the
     * company's own server-side readers; anything a person asks for goes
     * through transcript().
     */
    listTranscriptSegments: (callId: string, since?: number): Promise<TranscriptSegment[]> => d.transcripts.list(callId, since),

    /**
     * Company Brain: switch it on (a member in the live call) or off (anyone
     * in it). Everyone in the call sees the change. Nothing is answered here.
     */
    async setBrain(userId: string, id: string, on: boolean): Promise<CallDto> {
      if (typeof on !== 'boolean') throw new CallsError('invalid', 'calls_err_on_bool')
      await brainMember(userId)
      const rec = await visible(userId, id)
      inTheCall(rec, userId)
      const after = await mutate(id, (r) => (on ? brainOn(r, userId, now(), newId()) : brainOff(r, userId, now())))
      return dto(after, await peopleFor(userId))
    },

    /**
     * The call's agenda and the time spent per point (wish round 12-10):
     * whoever may see the call — during it and after (the recap, the agent).
     */
    async agenda(userId: string, id: string): Promise<{ agenda: CallAgendaPointDto[]; segments: AgendaSegment[] }> {
      const rec = await visible(userId, id)
      return { agenda: dto(rec, await peopleFor(userId)).agenda, segments: agendaSegments(rec.call.agenda, now()) }
    },

    /** Replace the agenda (add, rename, reorder, remove); a known point keeps its time cuts and tick. */
    async setAgenda(userId: string, id: string, raw: unknown): Promise<CallDto> {
      const points = parseAgenda(raw)
      return agendaAct(await visible(userId, id), (r) => setAgenda(r, points, newId), { userId })
    },

    /** The time cut: the running point ends now and the next (or `pointId`) starts — anyone in the call. */
    async agendaNext(userId: string, id: string, pointId?: unknown): Promise<CallDto> {
      if (pointId !== undefined && pointId !== null && typeof pointId !== 'string') throw new CallsError('invalid', 'calls_err_point_id_text')
      const rec = await visible(userId, id)
      inTheCall(rec, userId)
      return agendaAct(rec, (r) => nextPoint(r, now(), (pointId ?? undefined) as string | undefined), { userId })
    },

    /** Tick a point done or untick it (a person's word: the transcript never ticks it again). */
    async agendaTick(userId: string, id: string, pointId: unknown, done: unknown): Promise<CallDto> {
      if (typeof pointId !== 'string' || typeof done !== 'boolean') throw new CallsError('invalid', 'calls_err_point_id_done')
      return agendaAct(await visible(userId, id), (r) => tickPoint(r, pointId, done, userId, now()), { userId })
    },

    /** A guest in the call: the time cut. */
    async guestAgendaNext(token: string, pointId?: unknown): Promise<CallDto> {
      if (pointId !== undefined && pointId !== null && typeof pointId !== 'string') throw new CallsError('invalid', 'calls_err_point_id_text')
      const { rec, guest } = await usableGuest(token)
      inTheCall(rec, guestIdentity(guest.id))
      return agendaAct(rec, (r) => nextPoint(r, now(), (pointId ?? undefined) as string | undefined), 'guest')
    },

    /** A guest in the call: tick or untick a point. */
    async guestAgendaTick(token: string, pointId: unknown, done: unknown): Promise<CallDto> {
      if (typeof pointId !== 'string' || typeof done !== 'boolean') throw new CallsError('invalid', 'calls_err_point_id_done')
      const { rec, guest } = await usableGuest(token)
      inTheCall(rec, guestIdentity(guest.id))
      return agendaAct(rec, (r) => tickPoint(r, pointId, done, guestIdentity(guest.id), now()), 'guest')
    },

    /**
     * Someone in the call asks the Brain (the only way it ever answers): from
     * what it heard while listening and the asker's own Memory, run as the
     * asker. The answer is theirs alone until they share it.
     */
    async askBrain(userId: string, id: string, rawQuestion: unknown): Promise<BrainAnswerDto> {
      const question = parseQuestion(rawQuestion)
      await brainMember(userId)
      const rec = await visible(userId, id)
      inTheCall(rec, userId)
      if (!brainListening(rec)) throw new CallsError('conflict', 'calls_err_brain_not_listening')
      // The answer is the asker's: the people in it are named as the asker is shown them (privacy mode).
      const s = await shownTo(userId)
      const askerName = displayName(s.people.get(userId))
      if (!askerName) throw new CallsError('not_found', 'calls_err_call_not_found')
      const view = dto(rec, s.people)
      const heard = await heardText(rec, view, s)
      const text = (await d.brain.answer({ askerId: userId, askerName, question, callTitle: rec.call.title, people: peopleInCall(view), heard })).trim()
      if (text === '') throw new Error(`calls: the Company Brain gave an empty answer (${id})`)
      const answer = { id: newId(), callId: id, askedBy: userId, question, answer: text.slice(0, MAX_BRAIN_ANSWER), askedAt: now() }
      await d.brainAnswers.add(answer)
      return { id: answer.id, question, answer: answer.answer, askedAt: answer.askedAt.toISOString(), shared: false }
    },

    /** My own answers in this call (the panel after a reload). */
    async myBrainAnswers(userId: string, id: string): Promise<BrainAnswerDto[]> {
      await brainMember(userId)
      const rec = await visible(userId, id)
      return (await d.brainAnswers.listMine(id, userId)).map((a) => ({
        id: a.id,
        question: a.question,
        answer: a.answer,
        askedAt: a.askedAt.toISOString(),
        shared: rec.brainShared.some((s) => s.id === a.id),
      }))
    },

    /** The asker shares one of their answers with the colleagues in the call (labelled: the Brain, asked by them). */
    async shareBrainAnswer(userId: string, id: string, answerId: unknown): Promise<CallDto> {
      if (typeof answerId !== 'string') throw new CallsError('invalid', 'calls_err_answer_id_text')
      await brainMember(userId)
      await visible(userId, id)
      const a = await d.brainAnswers.get(answerId)
      if (!a || a.callId !== id || a.askedBy !== userId) throw new CallsError('not_found', 'calls_err_answer_not_found')
      const shared = { id: a.id, callId: a.callId, askedBy: a.askedBy, question: a.question, answer: a.answer, askedAt: a.askedAt }
      const after = await mutate(id, (r) => shareBrainAnswer(r, shared, now()))
      return dto(after, await peopleFor(userId))
    },

    /**
     * After the call, for whoever switched the Company Brain on: the call's shared recap
     * (round 12-10 — one recap per call for the whole company, written from its whole
     * transcript; see transcriptSummary). Kept as its own tool so the Brain's switcher keeps their button.
     */
    async brainRecap(userId: string, id: string): Promise<{ recap: string }> {
      await brainMember(userId)
      const rec = await visible(userId, id)
      if (isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_recap_after_call')
      if (!brainTurnedOnBy(rec).includes(userId)) throw new CallsError('forbidden', 'calls_err_recap_for_brain_owner')
      return { recap: await writeCallRecap(userId, rec) }
    },

    /**
     * The call's shared recap (round 12-10, owner: "a visible artifact for all team members"):
     * written now from the ended call's whole transcript and chat by a member who was in it,
     * kept as the ONE recap of the call (a newer one replaces it) — every company member reads
     * it (calls.recap_get); a DM call's stays with its participants.
     */
    async transcriptSummary(userId: string, id: string): Promise<{ summary: string }> {
      await brainMember(userId)
      const rec = await visible(userId, id)
      const p = rec.participants.find((x) => x.userId === userId)
      if (!p || p.joinedAt === null) throw new CallsError('forbidden', 'calls_err_recap_participants')
      if (isLive(rec.call.state)) throw new CallsError('conflict', 'calls_err_summary_after_call')
      return { summary: await writeCallRecap(userId, rec) }
    },

    /**
     * Read a call's shared recap (calls.recap_get): any company member; a DM call's only
     * for its participants. `recap` null: none written yet.
     */
    async callRecap(userId: string, id: string): Promise<{ callId: string; title: string; recap: string | null }> {
      await brainMember(userId)
      const rec = await recapReadable(userId, id)
      const kept = await d.brainAnswers.callRecaps([id])
      return { callId: id, title: rec.call.title, recap: kept.get(id) ?? null }
    },

    /**
     * "Todos übernehmen" (owner, 2026-12-15): the to-dos of a call's shared recap, for whoever may
     * read it — each free, mine, or someone else's task already.
     */
    async recapTodos(userId: string, id: string): Promise<{ callId: string; todos: RecapTodoDto[] }> {
      const { todos } = await currentRecapTodos(userId, id)
      return { callId: id, todos: todos.map((t) => recapTodoDto(t, userId)) }
    },

    /**
     * Takes these to-dos of the recap: each becomes my own task through `createTask` (Memory's
     * memory.create_task, run as me). One someone took first is skipped and named in `alreadyTaken`;
     * a task that could not be made gives its to-do back and fails loud (the ones made before stay).
     */
    async takeRecapTodos(
      userId: string,
      id: string,
      todoIds: string[],
      createTask: (title: string) => Promise<{ taskId: string }>,
    ): Promise<{ callId: string; taken: { todoId: string; taskId: string }[]; alreadyTaken: string[]; todos: RecapTodoDto[] }> {
      const ids = [...new Set(todoIds)]
      if (ids.length === 0) throw new CallsError('invalid', 'calls_err_pick_todo')
      const { recap, todos } = await currentRecapTodos(userId, id)
      const unknown = ids.filter((t) => !todos.some((x) => x.id === t))
      if (unknown.length > 0) throw new CallsError('not_found', 'calls_err_no_such_todo')
      const taken: { todoId: string; taskId: string }[] = []
      const alreadyTaken: string[] = []
      for (const todoId of ids) {
        const claimed = await d.recapTodos.take(id, todoId, userId, now())
        if (!claimed) {
          alreadyTaken.push(todoId)
          continue
        }
        let taskId: string
        try {
          ;({ taskId } = await createTask(claimed.text))
        } catch (err) {
          await d.recapTodos.release(todoId, userId)
          throw err
        }
        await d.recapTodos.setTask(todoId, taskId)
        taken.push({ todoId, taskId })
      }
      // Rewritten meanwhile: the list read before, with what was taken just now.
      const after = (await d.recapTodos.list(id, recap)) ?? todos.map((t) => (taken.some((x) => x.todoId === t.id) ? { ...t, takenBy: userId, taskId: taken.find((x) => x.todoId === t.id)!.taskId } : t))
      return { callId: id, taken, alreadyTaken, todos: after.map((t) => recapTodoDto(t, userId)) }
    },

    /**
     * My /calls rows' recap: per ended call its shared recap, or null where it has a
     * transcript (or chat) and I was in it — then the row offers "Make summary". Others are absent.
     */
    async recapsForList(userId: string, calls: CallDto[]): Promise<Record<string, string | null>> {
      const ended = calls.filter((c) => !isLive(c.state))
      const ids = ended.map((c) => c.id)
      const [said, written, kept] = await Promise.all([d.transcripts.countByCall(ids), d.chat.countByCall(ids), d.brainAnswers.callRecaps(ids)])
      const wasIn = (c: CallDto) => c.participants.some((p) => p.userId === userId && p.joinedAt !== null)
      const offered = ended
        .filter((c) => kept.has(c.id) || (wasIn(c) && (said.get(c.id) ?? 0) + (written.get(c.id) ?? 0) > 0))
        .map((c) => c.id)
      return Object.fromEntries(offered.map((id) => [id, kept.get(id) ?? null]))
    },

    /**
     * The topic lines of the recaps recapsForList offered this person (owner 2026-12-21: the
     * dashboard shows one sentence per call, not the recap). Only calls with a kept recap; one kept
     * before topic lines has none.
     */
    async recapTopicsForList(summaries: Record<string, string | null>): Promise<Record<string, string>> {
      const ids = Object.entries(summaries)
        .filter(([, recap]) => recap !== null)
        .map(([id]) => id)
      return Object.fromEntries(await d.brainAnswers.callRecapTopics(ids))
    },

    /** Stores every windowed meeting whose window closed with nobody in it as over; returns how many changed. */
    async expireWindows(): Promise<number> {
      const ids = await d.store.windowsEndedBefore(new Date(now().getTime() - WINDOW_GRACE_MS))
      const errors: unknown[] = []
      let changed = 0
      for (const id of ids) {
        try {
          const out = await d.store.mutate(id, (r) => expireWindow(r, now()))
          if (out && !sameRecord(out.before, out.after)) {
            changed++
            await noticeRing(out.before, out.after)
            await afterChange(out.before, out.after)
          }
        } catch (err) {
          errors.push(err)
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, `calls: ${errors.length} of ${ids.length} meeting windows failed to close`)
      return changed
    },

    /** Stores every elapsed ring window as missed; returns how many calls changed. */
    async expireRinging(): Promise<number> {
      const ids = await d.store.ringingStartedBefore(new Date(now().getTime() - RING_TIMEOUT_MS))
      const errors: unknown[] = []
      let changed = 0
      for (const id of ids) {
        try {
          const out = await d.store.mutate(id, (r) => timeout(r, now()))
          if (out && !sameRecord(out.before, out.after)) {
            changed++
            await noticeRing(out.before, out.after)
            await afterChange(out.before, out.after)
          }
        } catch (err) {
          errors.push(err)
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, `calls: ${errors.length} of ${ids.length} ring timeouts failed`)
      return changed
    },

    /** The webhook's facts: who really joined and left. Unknown rooms and uninvited identities change nothing. */
    async applyWebhook(ev: CallWebhookEvent): Promise<{ applied: boolean }> {
      const rec = await d.store.getByRoom(ev.room)
      if (!rec) return { applied: false }
      let change: (r: CallRecord) => CallRecord
      if (ev.kind === 'room_finished') change = (r) => roomFinished(r, now())
      else {
        if (!rec.participants.some((p) => p.userId === ev.identity)) {
          console.warn('[calls] webhook for someone not invited to the call; ignored', { callId: rec.call.id, kind: ev.kind })
          return { applied: false }
        }
        change = ev.kind === 'participant_joined' ? (r) => joined(r, ev.identity, now()) : (r) => left(r, ev.identity, now())
      }
      const out = await d.store.mutate(rec.call.id, change)
      if (!out || sameRecord(out.before, out.after)) return { applied: false }
      await noticeWaiting(out.after)
      await afterChange(out.before, out.after)
      return { applied: true }
    },
  }
  return api
}
