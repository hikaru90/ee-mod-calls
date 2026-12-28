import {
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  primaryKey,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
})

/**
 * Calls (migrations 0122, 0152, 0157, 0159, 0169, 0198, 0207, 0271, 0272). Since calls is on the SDK
 * these tables live in the module's own schema mod_calls (adopted from the company schema by the
 * module host, src/lib/server/module-db-adopt.ts LEGACY_MODULE_TABLES) and are reached only on the
 * module's own connection (ctx.data.db()). No foreign key into the core. No RLS: access is
 * decided in the calls service (modules/calls/service.ts). The partial unique
 * index call_live_context_idx (one live call per DM/channel) and the schedule
 * checks live in the SQL. call_guest: people outside the company invited by
 * email; only the SHA-256 of their link token is stored.
 * call_transcript_segment: what one person said in one ~30 s chunk of their
 * own microphone (the audio itself is never stored); seq is arrival order.
 */

export const calls = pgTable('call', {
  id: uuid('id').primaryKey().defaultRandom(),
  roomName: text('room_name').notNull().unique('call_room_name_unique'),
  contextKind: text('context_kind', { enum: ['dm', 'channel', 'meeting'] }).notNull(),
  contextId: text('context_id'),
  title: text('title').notNull(),
  startedBy: text('started_by').notNull(),
  state: text('state', { enum: ['scheduled', 'ringing', 'active', 'ended', 'missed', 'declined', 'cancelled'] })
    .default('ringing')
    .notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  scheduledStart: timestamp('scheduled_start', { withTimezone: true }),
  scheduledEnd: timestamp('scheduled_end', { withTimezone: true }),
  externalUrl: text('external_url'),
  /** The call-wide transcription switch (0207): null = on; else who turned it off. */
  transcriptionOffBy: text('transcription_off_by'),
  /** The call's agenda (0269, modules/calls/agenda.ts): ordered points, their time cuts and ticks. */
  agenda: jsonb('agenda').default([]).notNull(),
})

export const callGuests = pgTable('call_guest', {
  id: uuid('id').primaryKey(),
  callId: uuid('call_id')
    .notNull()
    .references(() => calls.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull().unique('call_guest_token_hash_unique'),
  invitedBy: text('invited_by').notNull(),
  invitedAt: timestamp('invited_at', { withTimezone: true }).defaultNow().notNull(),
  displayName: text('display_name'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
})

export const callParticipants = pgTable(
  'call_participant',
  {
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    invitedAt: timestamp('invited_at', { withTimezone: true }).defaultNow().notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    leftAt: timestamp('left_at', { withTimezone: true }),
    response: text('response', { enum: ['accepted', 'declined', 'none'] })
      .default('none')
      .notNull(),
    transcribe: boolean('transcribe').default(true).notNull(),
  },
  (t) => [primaryKey({ columns: [t.callId, t.userId], name: 'call_participant_pk' })],
)

export const callTranscriptSegments = pgTable(
  'call_transcript_segment',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    /** The participant id: a user id, or guest:<id> for a guest. */
    speakerId: text('speaker_id').notNull(),
    speakerKind: text('speaker_kind', { enum: ['member', 'guest'] }).notNull(),
    /** The speaker's name when they spoke (a guest's name, a member's display name). */
    speakerName: text('speaker_name').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('call_transcript_segment_call_idx').on(t.callId, t.startedAt, t.seq)],
)

/**
 * The Company Brain in a call (migration 0159, modules/calls/brain.ts).
 * call_brain_listen: each stretch it listened — switched on by a member in the
 * call, off by anyone in it (off_by) or by the call ending (off_by null); at
 * most one open per call (call_brain_listen_open_idx in the SQL).
 * call_brain_answer: what it answered one person, private to them (it may come
 * from their own Memory) until they share it with the call (shared_at).
 */
export const callBrainListens = pgTable(
  'call_brain_listen',
  {
    id: uuid('id').primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    onBy: text('on_by').notNull(),
    onAt: timestamp('on_at', { withTimezone: true }).notNull(),
    offAt: timestamp('off_at', { withTimezone: true }),
    offBy: text('off_by'),
  },
  (t) => [index('call_brain_listen_call_idx').on(t.callId, t.onAt)],
)

export const callBrainAnswers = pgTable(
  'call_brain_answer',
  {
    id: uuid('id').primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    askedBy: text('asked_by').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull(),
    sharedAt: timestamp('shared_at', { withTimezone: true }),
  },
  (t) => [index('call_brain_answer_asker_idx').on(t.callId, t.askedBy, t.askedAt)],
)

/**
 * Chat in a call (migration 0169, modules/calls/chat.ts): one line a person
 * in the call wrote — a member (user id) or a guest (guest:<id>), with their
 * name when they wrote it. seq is arrival order (a live reader's cursor).
 */
/** A pasted image in a call's chat (migration 0198): bytes kept with the call — a guest has no Drive. */
export const callChatImages = pgTable(
  'call_chat_image',
  {
    id: uuid('id').primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    uploadedBy: text('uploaded_by').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('call_chat_image_call_idx').on(t.callId)],
)

/** The Company Brain's recap of a call, kept for whoever made it (migration 0198): shown on their /calls row. */
export const callBrainRecaps = pgTable(
  'call_brain_recap',
  {
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    recap: text('recap').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.callId, t.userId], name: 'call_brain_recap_pk' })],
)

/** One shared recap per call (0268): what happened, takeaways, to-dos — every member reads it (a DM call's: its participants). */
export const callRecaps = pgTable('call_recap', {
  callId: uuid('call_id')
    .primaryKey()
    .references(() => calls.id, { onDelete: 'cascade' }),
  recap: text('recap').notNull(),
  /** One sentence on what the call was about, written with the recap (module migration 0004); null on recaps kept before it. */
  topic: text('topic'),
  writtenBy: text('written_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  /** When its to-dos were read out of it (call_recap_todo, module migration 0002); null: not yet, or the recap was rewritten since. */
  todosReadAt: timestamp('todos_read_at', { withTimezone: true }),
})

/**
 * A recap's to-dos (module migration 0002, "Todos übernehmen"): read out of the call's shared recap
 * once, in order; a person takes one and it becomes their own task (task_id: Memory's id).
 */
export const callRecapTodos = pgTable(
  'call_recap_todo',
  {
    id: uuid('id').primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    takenBy: text('taken_by'),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    taskId: text('task_id'),
  },
  (t) => [index('call_recap_todo_call_idx').on(t.callId, t.position)],
)

export const callChatMessages = pgTable(
  'call_chat_message',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    callId: uuid('call_id')
      .notNull()
      .references(() => calls.id, { onDelete: 'cascade' }),
    authorId: text('author_id').notNull(),
    authorKind: text('author_kind', { enum: ['member', 'guest'] }).notNull(),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    /** A pasted image (0198); the body may then be empty. */
    imageId: uuid('image_id').references(() => callChatImages.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('call_chat_message_call_idx').on(t.callId, t.seq)],
)

/** The module's tables on its own connection (live.ts callsDb). */
export type CallsDb = PostgresJsDatabase<typeof import('./schema')>

/** The company's call settings (module migration 0003, wish 94e80c70): one jsonb value per key, set by an admin. */
export const callSettings = pgTable('call_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** When a person last looked at their missed calls (module migration 0005, wish 59c52197). */
export const callMissedSeen = pgTable('call_missed_seen', {
  userId: text('user_id').primaryKey(),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
})
