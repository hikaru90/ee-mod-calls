import type { AgendaPoint } from './agenda'
/**
 * Calls domain types and the storage seam (Postgres in db-store.ts,
 * in-memory in memory-store.ts for tests). Tables: `call`, `call_participant`
 * (drizzle/0122_calls.sql), `call_guest` (drizzle/0152_call_guest_invites.sql),
 * `call_transcript_segment` (drizzle/0157_call_transcripts.sql, ./transcript.ts),
 * `call_brain_listen` and `call_brain_answer` (drizzle/0159_call_brain.sql, ./brain.ts).
 */

export const CALL_CONTEXT_KINDS = ['dm', 'channel', 'meeting'] as const
export type CallContextKind = (typeof CALL_CONTEXT_KINDS)[number]

export const CALL_STATES = ['scheduled', 'ringing', 'active', 'ended', 'missed', 'declined', 'cancelled'] as const
export type CallState = (typeof CALL_STATES)[number]

export const CALL_RESPONSES = ['accepted', 'declined', 'none'] as const
export type CallResponse = (typeof CALL_RESPONSES)[number]

export type Call = {
  id: string
  /** The LiveKit room (unique). */
  roomName: string
  contextKind: CallContextKind
  /** The DM/channel conversation id; null for a meeting. */
  contextId: string | null
  title: string
  /** A person's user id, or the agent principal that started a meeting. */
  startedBy: string
  state: CallState
  startedAt: Date
  endedAt: Date | null
  /**
   * A windowed meeting (booked with a start and a duration, or started now
   * with guests): open for joining until scheduledEnd + WINDOW_GRACE_MS
   * instead of ringing for 45 seconds. Both null for every other call.
   */
  scheduledStart: Date | null
  scheduledEnd: Date | null
  /** Another provider's call link (Zoom, Teams, Google Meet …): no LiveKit room is used. */
  externalUrl: string | null
  /**
   * The call-wide transcription switch (migration 0207): null while it is on;
   * otherwise the participant id of whoever turned it off. While it is off no
   * microphone in the call is transcribed, whatever each person's own switch says.
   */
  transcriptionOffBy: string | null
  /** The call's agenda (migration 0269, ./agenda.ts): ordered points with their time cuts and ticks. */
  agenda: AgendaPoint[]
}

export type Participant = {
  callId: string
  userId: string
  invitedAt: Date
  /** First time LiveKit saw them in the room (webhook), null until then. */
  joinedAt: Date | null
  /** Set when they leave; cleared when they rejoin. */
  leftAt: Date | null
  response: CallResponse
  /**
   * Their own microphone is transcribed (call transcripts, migration 0157):
   * consent per person, on by default, switched by them alone.
   */
  transcribe: boolean
}

/**
 * Someone outside the company, invited by email to a windowed meeting. Their
 * participant row's user id is guestIdentity(id) (also their LiveKit identity).
 */
export type Guest = {
  id: string
  callId: string
  email: string
  /** SHA-256 (hex) of the link token; the token itself is never stored. */
  tokenHash: string
  invitedBy: string
  invitedAt: Date
  /** The name they gave on the guest page; null until they join. */
  displayName: string | null
  revokedAt: Date | null
}

/**
 * One stretch of the Company Brain listening to a call (./brain.ts): switched
 * on by a company member in the call, off by anyone in it — or by the call
 * ending (offBy null). At most one is open per call.
 */
export type BrainListen = {
  id: string
  callId: string
  onBy: string
  onAt: Date
  offAt: Date | null
  /** Who switched it off; null while open, or when the call's end closed it. */
  offBy: string | null
}

/** A Brain answer its asker shared with the call (the colleagues in it see it). */
export type SharedBrainAnswer = {
  id: string
  callId: string
  askedBy: string
  question: string
  answer: string
  askedAt: Date
  sharedAt: Date
}

export type CallRecord = {
  call: Call
  participants: Participant[]
  guests: Guest[]
  /** When the Company Brain listened (oldest first). */
  brainListens: BrainListen[]
  /** Brain answers shared with the call (oldest first). */
  brainShared: SharedBrainAnswer[]
}

/** A second live call for the same DM/channel loses: the caller gets the existing one. */
export type InsertResult = { ok: true } | { ok: false; existing: CallRecord | null }

export type CallsStore = {
  /** Refused (ok: false) only when the context already has a live (ringing/active) call. */
  insert(rec: CallRecord): Promise<InsertResult>
  get(id: string): Promise<CallRecord | null>
  getByRoom(roomName: string): Promise<CallRecord | null>
  /** The call a guest link belongs to (by the SHA-256 of its token). */
  getByGuestTokenHash(tokenHash: string): Promise<CallRecord | null>
  liveForContext(kind: CallContextKind, contextId: string): Promise<CallRecord | null>
  /** Calls the person was part of, newest first. */
  listForUser(userId: string, limit: number): Promise<CallRecord[]>
  /** Calls a principal started, newest first. */
  listStartedBy(principalId: string, limit: number): Promise<CallRecord[]>
  /** Ringing/active calls the person is part of. */
  liveForUser(userId: string): Promise<CallRecord[]>
  /** Ids of calls still ringing that started at or before `cutoff`. */
  ringingStartedBefore(cutoff: Date): Promise<string[]>
  /** Ids of live windowed meetings whose scheduled end is at or before `cutoff`. */
  windowsEndedBefore(cutoff: Date): Promise<string[]>
  /** Calls that are over (ended, missed, declined), by id, after `afterId` (null: from the first): the ledger's backfill (./interactions.ts). */
  scanOver(afterId: string | null, limit: number): Promise<CallRecord[]>
  /**
   * Locks the call, applies `change` to its current record and stores the
   * result when it differs (then wakes every listening process): call state,
   * participants and guests (new ones inserted, name / revocation updated).
   * A throw in `change` stores nothing. Null when the call does not exist.
   */
  mutate(id: string, change: (rec: CallRecord) => CallRecord): Promise<{ before: CallRecord; after: CallRecord } | null>
}

export type CallPerson = { id: string; name: string; email: string }

/** The company's people (display names) and their roles; null role = not a member. */
export type CallsDirectory = {
  listPeople(): Promise<CallPerson[]>
  role(userId: string): Promise<'owner' | 'admin' | 'member' | null>
}
