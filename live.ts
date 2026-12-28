import type { CallBrain } from './brain'
import type { CallContextPort, CallLogPort } from './context-port'
import type { CallsDirectory } from './store'
import type { CallCalendarEvent, CallsMail } from './service'
import type { PersonalMail } from 'eigen-sdk/official'
import { drizzle } from 'drizzle-orm/postgres-js'
import {
  authOf,
  decisionsOf,
  directoryOf,
  hubServices,
  installOf,
  interactionsOf,
  isLlmNotConfigured,
  mailOf,
  notificationSettingsOf,
  presenceOf,
  privacyOf,
  speechOf,
  timeOf,
  notificationsOf,
  toolErrorCode,
  chatImagesOf,
  companyLocale,
  type OfficialModuleContext,
} from 'eigen-sdk/official'
import { callsContext } from './context'
import * as schema from './schema'
import type { CallsDb } from './schema'
import { dbBrainAnswerStore } from './brain-db-store'
import { dbRecapTodoStore } from './recap-todo-db-store'
import { dbCallSettingsStore } from './settings'
import { dbMissedSeenStore } from './missed-seen'
import { liveBrain } from './brain-live'
import { CALLS_CHAT_NOTIFY_CHANNEL, chatSeqOf, dbChatStore } from './chat-db-store'
import { CALLS_NOTIFY_CHANNEL, dbCallsStore } from './db-store'
import { CallsError } from './errors'
import { CallsHub } from './hub'
import { liveRoomControl, livekitConfig } from './livekit'
import { callsReporter, type CallsReporter } from './interactions'
import { createCallsService, type CallAgendaJudge, type CallRingNotice, type CallsCalendar, type CallSpeech, type CallsService } from './service'
import { RING_TIMEOUT_MS } from './state'
import { dbTranscriptStore } from './transcript-db-store'

/**
 * Live wiring, all through the SDK context the core's module host injects (plan/phase-module-repos.md
 * R1, R3): the Postgres store on the module's own connection (ctx.data.db(), schema mod_calls; no
 * RLS), the member list as directory, LiveKit from the env (read at use time), Messages' conversation
 * ports, one hub per process fed by LISTEN ee_calls (call changes) and LISTEN ee_calls_chat (chat
 * lines), and a sweep that stores elapsed ring windows (every read also derives them, so a slow
 * sweep is never visible).
 */

/** The module's tables on its own connection (schema.ts). */
export const callsDb = (ctx: OfficialModuleContext): CallsDb => drizzle(ctx.data.db(), { schema })

const SWEEP_MS = Math.min(5_000, RING_TIMEOUT_MS)

let servicePromise: Promise<CallsService> | null = null
let hubPromise: Promise<CallsHub> | null = null

function liveDirectory(ctx: OfficialModuleContext): CallsDirectory {
  return {
    listPeople: () => directoryOf(ctx).members(),
    role: (userId) => authOf(ctx).roleOf(userId),
  }
}

/**
 * Call transcripts' speech to text: the app's one transcription path
 * (`transcribeAudio`, STT_MODEL qwen/qwen3-asr-1.7b, through the gateway) on
 * the company's AI provider — like dictation, so every member (and a guest,
 * billed to the host) is transcribed without a provider of their own.
 *
 * Declared as private content (`contentOrigin: 'memory'`, the gateway's only
 * "never keep the text" origin): what people say in a call is not written to
 * the server log or the AI usage log; cost, model and timing are kept.
 *
 * No vocabulary prompt (it has no effect on this model, plan/progress.md
 * 2026-11-19) and no LLM judge per chunk: the browser drops silent chunks
 * before upload ($lib/voice/clip-speech.ts).
 */
const liveSpeech = (ctx: OfficialModuleContext): CallSpeech => async ({ userId, audio }) => {
  try {
    return await ctx.llm.onCompanyProvider(() => speechOf(ctx).transcribe({ userId, audio, task: 'speech.stt', contentOrigin: 'memory' }))
  } catch (err) {
    if (isLlmNotConfigured(err)) throw new CallsError('unavailable', 'calls_err_speech_not_set_up')
    throw new Error(`speech to text failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
}

/**
 * Wish bfee466e: ringing on each person's devices (their own language, read in
 * their own scope like every push to a person); a person without a device with
 * notifications on is skipped (the in-app card still rings). Every person is
 * tried; failures are thrown together after.
 */
const liveRing = (ctx: OfficialModuleContext): CallRingNotice => ({
  async ringing({ call, userIds }) {
    const { ringNotification } = await import('./ring-push')
    await eachPerson(userIds, async (u) => {
      await ctx.push.toPerson(u, ringNotification(call, await ctx.people.uiLocale(u)))
    })
  },
  async stopped({ callId, userIds }) {
    const { ringTag } = await import('./ring-push')
    await eachPerson(userIds, async (u) => {
      await ctx.push.clear(u, { tag: ringTag(callId) })
    })
  },
  // Clearing a notice also tells the person's open tabs (the core's live channel): the sidebar counts again.
  async missedSeen({ userId, callId }) {
    const { ringTag } = await import('./ring-push')
    await ctx.push.clear(userId, { tag: ringTag(callId) })
  },
  /**
   * Wish round 12-10: people are in a scheduled call these invitees are not in. Skipped for whoever
   * switched the alert off (notifications.settings_set callWaitingAlertsEnabled) or is on Do not disturb;
   * the in-app jingle decides the same in the browser.
   */
  async waiting({ call, userIds }) {
    const { waitingNotification } = await import('./ring-push')
    const tracker = await presenceOf(ctx).tracker()
    const settings = notificationSettingsOf(ctx)
    await eachPerson(userIds, async (u) => {
      if (!(await settings.callWaitingAlertsEnabled(u)) || tracker.get(u).doNotDisturb) return
      await ctx.push.toPerson(u, waitingNotification(call, u, await ctx.people.uiLocale(u)))
    })
  },
  /**
   * A planned meeting told to its colleagues (wish 82d4a652: added to it; moved; called off): one
   * bell notice each (notificationsOf — the core also pushes it to their devices, so no push here),
   * in their own language and zone.
   */
  async meeting({ kind, call, userIds }) {
    const { meetingNotice } = await import('./ring-push')
    await eachPerson(userIds, async (u) => {
      const locale = await ctx.people.uiLocale(u)
      const zone = await timeOf(ctx).zoneOf(u)
      await notificationsOf(ctx).notify(u, meetingNotice(kind, call, locale, zone))
    })
  },
})

/** Company mail plus the organiser's own mailbox (Email's `email.personal-mail`, looked up on every use). */
function liveCallsMail(ctx: OfficialModuleContext): CallsMail {
  const company = mailOf(ctx).company
  const personal = () => ctx.ports.get<PersonalMail>('email.personal-mail')
  return {
    isConfigured: () => company.isConfigured(),
    send: (input) => company.send(input),
    ownMailbox: async (userId) => (await personal()).ownMailbox(userId),
    sendFromMailbox: async (userId, mail) => (await personal()).send(userId, mail),
  }
}

async function eachPerson(userIds: string[], send: (userId: string) => Promise<void>): Promise<void> {
  const failed = (await Promise.allSettled(userIds.map(send))).filter((r) => r.status === 'rejected')
  if (failed.length > 0) throw new AggregateError(failed.map((r) => r.reason), `${failed.length} of ${userIds.length} ring pushes failed`)
}

/**
 * The Company Brain in a call (./brain-live.ts: the assistant's answer path,
 * as the asker). No AI provider on this server → 'unavailable' (the call goes
 * on; the panel says so), any other failure stays a failure.
 */
async function brainCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (isLlmNotConfigured(err)) throw new CallsError('unavailable', 'calls_err_ai_not_set_up')
    throw err
  }
}
/**
 * Wish 1f63200c: a call set up here goes into its host's calendar through Calendar's
 * `calendar.call-events` port, looked up on every use. Calendar not installed or switched off
 * (`port_unavailable`) is a real state of a server, said as 'off'; Calendar's refusal is thrown
 * with its sentence (the service reports it with the call).
 */
export const CALENDAR_CALL_EVENTS_PORT = 'calendar.call-events'
/** What Calls asks of Calendar's `calendar.call-events` port (Calendar's own types satisfy it; Calls never imports Calendar). */
export type CalendarCallEventsPort = {
  /** Places the call in this person's calendar; a refusal comes back as Calendar's sentence. */
  place(userId: string, event: CallCalendarEvent): Promise<{ ok: true; eventId: string } | { ok: false; message: string }>
}

export function calendarOverPort(get: <T>(name: string) => Promise<T>): CallsCalendar {
  return {
    async place(userId, event) {
      let port: CalendarCallEventsPort
      try {
        port = await get<CalendarCallEventsPort>(CALENDAR_CALL_EVENTS_PORT)
      } catch (err) {
        if (toolErrorCode(err) === 'port_unavailable') return 'off'
        throw err
      }
      const out = await port.place(userId, event)
      if (!out.ok) throw new Error(`Calendar: ${out.message}`)
      return 'placed'
    },
  }
}

/** Wish round 12-10: Clef decides per open agenda point (enforced, no current judge). */
const liveAgendaJudge = (ctx: OfficialModuleContext): CallAgendaJudge => async ({ requestedBy, items }) => {
  const { callsAgendaPointDone } = await import('./decision-kinds')
  // The batch API is pickMany (calendar's): the points are about the asker's own call, so they are its subject.
  const results = await decisionsOf(ctx).pickMany(callsAgendaPointDone, items, { requestedBy, subjectUserId: requestedBy })
  return results.map((r) => {
    if (r.outcome !== 'decided') throw new Error(`calls.agenda_point_done: expected a decision, got ${r.outcome}`)
    return r.choice
  })
}

const liveCallBrain = (ctx: OfficialModuleContext): CallBrain => {
  const brain = liveBrain(ctx)
  return {
    answer: (input) => brainCall(() => brain.answer(input)),
    recap: (input) => brainCall(() => brain.recap(input)),
    recapTodos: (input) => brainCall(() => brain.recapTodos(input)),
    recapTopic: (input) => brainCall(() => brain.recapTopic(input)),
  }
}

/** What the composition root hands Calls: its conversation ports, both answered by Messages. */
export type CallsPorts = { contexts: CallContextPort; log: CallLogPort }

/** This process's Calls service (first call wins; the ports are Messages' ports, looked up on every use). */
export function callsService(ports: CallsPorts, ctx: OfficialModuleContext = callsContext()): Promise<CallsService> {
  servicePromise ??= (async () => {
    const db = callsDb(ctx)
    const reporter = liveCallsReporter(ctx)
    const service = createCallsService({
      store: dbCallsStore(db),
      transcripts: dbTranscriptStore(db),
      speech: liveSpeech(ctx),
      brain: liveCallBrain(ctx),
      brainAnswers: dbBrainAnswerStore(db),
      recapTodos: dbRecapTodoStore(db),
      settings: dbCallSettingsStore(db),
      missedSeen: dbMissedSeenStore(db),
      chat: dbChatStore(db),
      chatImages: chatImagesOf(ctx),
      // Privacy mode, read fresh for each viewer (the core's rule: names shown, never stored, masked).
      privacy: (viewerId) => privacyOf(ctx).forViewer(viewerId),
      calendar: calendarOverPort(<T,>(name: string) => ctx.ports.get<T>(name)),
      contexts: ports.contexts,
      log: ports.log,
      directory: liveDirectory(ctx),
      livekit: () => livekitConfig(process.env),
      rooms: liveRoomControl(() => livekitConfig(process.env)),
      // Guest mails: from the organiser's own mailbox (Email's email.personal-mail port: filed in their Sent),
      // or company mail when they have none (the result says which: sentFrom).
      mail: liveCallsMail(ctx),
      origin: () => hubServices(ctx).origin(),
      companyName: () => installOf(ctx).company.name(),
      companyLocale: () => companyLocale(),
      ring: liveRing(ctx),
      agendaJudge: liveAgendaJudge(ctx),
      interactions: reporter,
      zoneOf: (userId) => timeOf(ctx).zoneOf(userId),
    })
    const sweep = setInterval(() => {
      service.expireRinging().catch((err) => console.error('[calls] ring-timeout sweep failed', err))
      service.expireWindows().catch((err) => console.error('[calls] meeting-window sweep failed', err))
    }, SWEEP_MS)
    sweep.unref()
    return service
  })().catch((err) => {
    servicePromise = null
    throw err
  })
  return servicePromise
}

/** This process's hub; the first call starts LISTEN ee_calls. */
export function callsHub(ports: CallsPorts, ctx: OfficialModuleContext = callsContext()): Promise<CallsHub> {
  hubPromise ??= (async () => {
    const hub = new CallsHub(await callsService(ports, ctx))
    const sql = ctx.data.db()
    await sql.listen(
      CALLS_NOTIFY_CHANNEL,
      (callId) => {
        hub.dispatch(callId).catch((err) => console.error('[calls] dispatch failed', { callId, err }))
      },
      () => {
        // Also runs on the first LISTEN (no subscribers yet: a no-op).
        hub.resync().catch((err) => console.error('[calls] resync after LISTEN reconnect failed', err))
      },
    )
    // Chat lines missed while LISTEN was down are not replayed here: the resync's call frames
    // make every open call view read its chat on from its own cursor.
    await sql.listen(CALLS_CHAT_NOTIFY_CHANNEL, (payload) => {
      Promise.resolve()
        .then(() => hub.dispatchChat(chatSeqOf(payload)))
        .catch((err) => console.error('[calls] chat dispatch failed', { payload, err }))
    })
    return hub
  })().catch((err) => {
    hubPromise = null
    throw err
  })
  return hubPromise
}

// ─── Calls ↔ Messages (plan/video-calls.md §2, plan/phase-module-releases.md §11) ──────────────
// Messages answers who may be in a DM/channel call and takes the call line when it is over, through
// its ports `messages.call-contexts` and `messages.call-log`, looked up on every use (never cached):
// a Messages that is switched off or not loaded fails loud (`port_unavailable`).

export const MESSAGES_CALL_CONTEXTS_PORT = 'messages.call-contexts'
export const MESSAGES_CALL_LOG_PORT = 'messages.call-log'

/** Calls' conversation ports over Messages' ports, resolved at call time. */
export function messagesCallsPorts(get: <T>(name: string) => Promise<T>): CallsPorts {
  const contexts = () => get<CallContextPort>(MESSAGES_CALL_CONTEXTS_PORT)
  return {
    contexts: {
      open: async (actorId, kind, contextId) => (await contexts()).open(actorId, kind, contextId),
      isMember: async (userId, kind, contextId) => (await contexts()).isMember(userId, kind, contextId),
    },
    log: {
      callEnded: async (ended) => (await get<CallLogPort>(MESSAGES_CALL_LOG_PORT)).callEnded(ended),
    },
  }
}

/** This process's Calls service, its conversations answered by Messages' ports. */
export async function liveCallsService(): Promise<CallsService> {
  const ctx = callsContext()
  return callsService(messagesCallsPorts(<T,>(name: string) => ctx.ports.get<T>(name)), ctx)
}

/** This process's Calls hub (LISTEN ee_calls). */
export async function liveCallsHub(): Promise<CallsHub> {
  const ctx = callsContext()
  return callsHub(messagesCallsPorts(<T,>(name: string) => ctx.ports.get<T>(name)), ctx)
}

/**
 * Calls' reports to the core's interaction ledger (./interactions.ts): the module's own tables, the
 * members' account addresses, the ledger bound to module `calls`. No ledger in the context (a core
 * older than coreApi 1.5.0) fails loud here.
 */
export function liveCallsReporter(ctx: OfficialModuleContext): CallsReporter {
  return callsReporter({ store: dbCallsStore(callsDb(ctx)), directory: liveDirectory(ctx), ledger: interactionsOf(ctx) })
}

/** lifecycle.memberRemoved: what Calls keeps of a member who left (db-store.ts forgetCallsMember). */
export async function liveForgetMember(ctx: OfficialModuleContext, memberId: string): Promise<void> {
  const { forgetCallsMember } = await import('./db-store')
  await forgetCallsMember(callsDb(ctx), memberId, directoryOf(ctx).formerMemberLabel())
}
