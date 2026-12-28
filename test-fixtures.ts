import type { AgendaPointDoneInput } from './decision-kinds'
import type { BrainAskInput, BrainRecapInput, RecapTodosInput, RecapTopicInput } from './brain'
import type { CallContext, CallContextPort, CallEnded, CallLogPort, ConversationKind } from './context-port'
import { MemoryBrainAnswerStore } from './brain'
import { MemoryRecapTodoStore } from './recap-todos'
import { MemoryChatStore } from './chat'
import { livekitConfig, type RoomControl } from './livekit'
import { MemoryCallsDirectory, MemoryCallsStore } from './memory-store'
import { callsReporter } from './interactions'
import { memoryCallSettingsStore } from './settings'
import { memoryMissedSeenStore } from './missed-seen'
import { createCallsService, type CallCalendarEvent, type CallsDeps, type CallSpeech, type MeetingNoticeKind } from './service'
import { MemoryTranscriptStore } from './transcript'
import { error } from '@sveltejs/kit'
import type { ModulePrivacyView, ModuleSpeech } from 'eigen-sdk/official'
import { bindTestPageActions, bindTestPageHost, memoryInteractions } from 'eigen-sdk/official/test-kernel'
import { _chunkDeps } from './routes/api/calls/transcript-chunk'

/**
 * The chat image compression in specs (the core's sharp step is the core's to test): a compressible
 * image comes back as a WebP of its own, so a spec sees that what is stored is what compression gave.
 */
export async function fakeCompressImage(file: { name: string; mime: string | null; bytes: Uint8Array }) {
  if (file.mime === null || !/^image\/(png|jpe?g|webp|avif)$/i.test(file.mime)) return file
  return { name: file.name.replace(/\.[^.]+$/, '') + '.webp', mime: 'image/webp', bytes: file.bytes.slice().reverse() }
}

/**
 * The page host and page actions a route spec runs against (the SDK's test doubles: the one error
 * shape, the sign-in refusal), and the core's audio upload rules for a transcript chunk, as a double:
 * the raw-body path of the core's readAudioUpload (empty, too large, an unsupported type are a 400)
 * and its MIME → format table.
 */
export function bindCallsTestHosts(): void {
  bindTestPageHost()
  bindTestPageActions()
  _chunkDeps.speech = () => testSpeech
}

const TEST_AUDIO_FORMATS: Record<string, string> = {
  'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac',
}
const testFormat = (mime: string) => TEST_AUDIO_FORMATS[mime.trim().toLowerCase().split(';')[0]?.trim() ?? ''] ?? null

export const testSpeech: ModuleSpeech = {
  async readAudioUpload(request, maxBytes) {
    const mimeType = (request.headers.get('content-type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? ''
    const bytes = new Uint8Array(await request.arrayBuffer())
    if (bytes.length === 0) error(400, 'audio file is empty')
    if (bytes.length > maxBytes) error(400, `audio file exceeds ${maxBytes} bytes`)
    if (!testFormat(mimeType)) error(400, `unsupported audio type: ${mimeType || 'unknown'}`)
    return { bytes, mimeType }
  },
  formatFromMime: testFormat,
  limits: { maxAudioBytes: 10 * 1024 * 1024, clipMaxSeconds: 300, clipMaxAudioBytes: 8 * 1024 * 1024 },
  transcribe: async () => {
    throw new Error('official test kernel: this spec gave no speech to text')
  },
}

/**
 * Privacy mode as the core rules it ($lib/server/privacy/rule.ts privacyView), for specs: off, every
 * helper returns its input; on, every listed member not on `shown` is hidden from everyone but
 * themself, and no email is shown.
 */
export function testPrivacyView(setting: { on: boolean; shown: ReadonlySet<string> }, memberIds: readonly string[], viewerId: string | null): ModulePrivacyView {
  if (!setting.on) {
    return {
      on: false,
      isHidden: () => false,
      presentPeople: (list) => list.map((p) => ({ ...p })),
      visiblePeople: (list) => [...list],
      displayName: (p) => p.name || p.email || '',
      maskNames: (names) => new Map(names),
      imageOf: (_id, image) => image,
      maskPerson: (p) => p,
    }
  }
  const hidden = new Set(memberIds.filter((id) => !setting.shown.has(id) && id !== viewerId))
  const isHidden = (id: string) => hidden.has(id)
  return {
    on: true,
    isHidden,
    presentPeople: (list) => list.filter((p) => !isHidden(p.id)).map((p) => ({ ...p, email: null })),
    visiblePeople: (list) => list.filter((p) => !isHidden(p.id)),
    displayName: (p) => (isHidden(p.id) ? 'Hidden person' : p.name?.trim() || 'Unnamed person'),
    maskNames: (names) => new Map([...names].map(([id, n]): [string, string] => [id, isHidden(id) ? 'Hidden person' : n])),
    imageOf: (id, image) => (isHidden(id) ? null : image),
    maskPerson: (p) => (isHidden(p.id) ? { ...p, name: 'Hidden person', ...(p.image === undefined ? {} : { image: null }) } : p),
  }
}

export const TEST_LIVEKIT_ENV = {
  LIVEKIT_URL: 'wss://rtc.os.example.test',
  LIVEKIT_API_URL: 'http://127.0.0.1:4001',
  LIVEKIT_API_KEY: 'APIcallsspec',
  LIVEKIT_API_SECRET: 'calls-spec-secret-0123456789abcdefghijklmnop',
}

/** Conversations with fixed members — the Messages side of the port, faked. */
export class FakeContextPort implements CallContextPort {
  readonly conversations = new Map<string, { kind: ConversationKind; title: string; memberIds: string[]; readOnly?: string[] }>()

  async open(actorId: string, kind: ConversationKind, id: string): Promise<CallContext | null> {
    const c = this.conversations.get(id)
    if (!c || c.kind !== kind || !c.memberIds.includes(actorId) || c.readOnly?.includes(actorId)) return null
    return { title: c.title, memberIds: [...c.memberIds] }
  }

  async isMember(userId: string, kind: ConversationKind, id: string): Promise<boolean> {
    const c = this.conversations.get(id)
    return !!c && c.kind === kind && c.memberIds.includes(userId)
  }
}

/** Four members (ann, ben, cat, dan), a DM ann+ben, channel #general (ann, ben, cat), a ticking clock. */
export function fixture(opts: { env?: Record<string, string | undefined> } = {}) {
  const store = new MemoryCallsStore()
  const directory = new MemoryCallsDirectory([
    { id: 'ann', name: 'Ann Example', email: 'ann@co.test' },
    { id: 'ben', name: 'Ben Example', email: 'ben@co.test' },
    { id: 'cat', name: 'Cat Example', email: 'cat@co.test' },
    { id: 'dan', name: 'Dan Example', email: 'dan@co.test' },
  ])
  const contexts = new FakeContextPort()
  contexts.conversations.set('dm-ann-ben', { kind: 'dm', title: 'Ann Example, Ben Example', memberIds: ['ann', 'ben'] })
  contexts.conversations.set('ch-general', { kind: 'channel', title: '#general', memberIds: ['ann', 'ben', 'cat'] })
  const closed: string[] = []
  const logged: CallEnded[] = []
  const log: CallLogPort = {
    async callEnded(ended) {
      logged.push(ended)
    },
  }
  const removed: [string, string][] = []
  const muted: [string, string][] = []
  const rooms: RoomControl = {
    async closeRoom(room) {
      closed.push(room)
    },
    async removeParticipant(room, identity) {
      removed.push([room, identity])
    },
    async muteMicrophone(room, identity) {
      muted.push([room, identity])
    },
  }
  const mail = {
    configured: true,
    sent: [] as { to: string; subject: string; html: string; text: string; replyTo?: string }[],
    /** Addresses whose send throws (SES refused). */
    failFor: new Set<string>(),
    async isConfigured() {
      return this.configured
    },
    async send(input: { to: string; subject: string; html: string; text: string; replyTo?: string }) {
      if (this.failFor.has(input.to)) throw new Error('SES said no')
      this.sent.push(input)
      return { id: `mail-${this.sent.length}`, status: 'sent' }
    },
    /** Members' own mailboxes (Email's email.personal-mail): none unless a test gives one. */
    mailboxes: new Map<string, { id: string; address: string }>(),
    /** Mails sent from a member's mailbox (filed in their Sent). */
    sentFromBox: [] as Array<{ userId: string; mailboxId: string; to: string[]; subject: string }>,
    /** Addresses the mailbox refuses (the mail service's reason). */
    refuseFor: new Set<string>(),
    async ownMailbox(userId: string) {
      return this.mailboxes.get(userId) ?? null
    },
    async sendFromMailbox(userId: string, m: { mailboxId: string; to: Array<{ name: string | null; address: string }>; subject: string }) {
      const to = m.to.map((x) => x.address)
      if (to.some((x) => this.refuseFor.has(x))) return { sent: false as const, reason: 'the address is suppressed' }
      this.sentFromBox.push({ userId, mailboxId: m.mailboxId, to, subject: m.subject })
      return { sent: true as const, messageId: `sent-${this.sentFromBox.length}` }
    },
  }
  /** Speech to text, faked: what the next chunk "says" (queued), and every chunk it heard. */
  const speech = {
    queue: [] as string[],
    calls: [] as Parameters<CallSpeech>[0][],
    next(text: string) {
      this.queue.push(text)
    },
  }
  const transcripts = new MemoryTranscriptStore()
  /** The Company Brain, faked: what it answers next (queued), and every ask / recap it was given. */
  const brain = {
    queue: [] as string[],
    asks: [] as BrainAskInput[],
    recaps: [] as BrainRecapInput[],
    /** The to-do lists it reads out of recaps next (queued), and every recap it was asked about. */
    todoLists: [] as string[][],
    todoAsks: [] as RecapTodosInput[],
    /** Every recap it was asked to write a topic line for (the line is "Topics: <call title>"). */
    topicAsks: [] as RecapTopicInput[],
    next(text: string) {
      this.queue.push(text)
    },
    nextTodos(todos: string[]) {
      this.todoLists.push(todos)
    },
  }
  const brainAnswers = new MemoryBrainAnswerStore()
  const settings = memoryCallSettingsStore()
  const recapTodos = new MemoryRecapTodoStore((callId) => brainAnswers.recaps.get(callId)?.recap)
  const chat = new MemoryChatStore()
  const brainOut = () => {
    const text = brain.queue.shift()
    if (text === undefined) throw new Error('fixture: no Brain answer queued (call f.brain.next first)')
    return text
  }
  let t = Date.UTC(2026, 10, 11, 9, 0, 0)
  let n = 0
  const clock = {
    tick: (ms: number) => (t += ms),
    now: () => new Date(t),
  }
  /** Calendar, faked (wish 1f63200c): every call placed; `off` = not running; `refuse` = its refusal. */
  const calendar = {
    placed: [] as { userId: string; event: CallCalendarEvent }[],
    off: false,
    refuse: null as string | null,
  }
  /** Ring notices (wish bfee466e): who was told a call rings / stopped ringing for them. */
  /** The agenda judge (Clef in the live wiring): every batch asked; titles answered "done". */
  const agenda = { asked: [] as AgendaPointDoneInput[][], done: new Set<string>() }
  const rings: Array<{ kind: 'ringing' | 'stopped'; callId: string; userIds: string[] }> = []
  /** Whose open tabs were told that missed calls are seen (wish 59c52197). */
  const seen: Array<{ userId: string; callId: string }> = []
  const waits: Array<{ callId: string; userIds: string[] }> = []
  /** Meeting notices to colleagues: added (wish 82d4a652), moved, called off. */
  const meetings: Array<{ kind: MeetingNoticeKind; callId: string; userIds: string[] }> = []
  const env = opts.env ?? TEST_LIVEKIT_ENV
  /** Privacy mode (off until a spec turns it on); `shown`: the admin's list of people who stay shown. */
  const privacy = { on: false, shown: new Set<string>() }
  /** The core's interaction ledger, in memory (the SDK's); `failing` makes the next reports throw. */
  const ledger = memoryInteractions()
  const ledgerState = { failing: false }
  const reporter = callsReporter({
    store,
    directory,
    ledger: {
      report: (reports, options) => {
        if (ledgerState.failing) return Promise.reject(new Error('ledger down'))
        return ledger.report('calls', reports, options)
      },
    },
  })
  const deps: CallsDeps = {
    store,
    contexts,
    log,
    directory,
    livekit: () => livekitConfig(env),
    rooms,
    mail,
    origin: async () => 'https://os.example.test',
    companyName: async () => 'Example Co',
    companyLocale: async () => 'en' as const,
    transcripts,
    speech: async (input) => {
      speech.calls.push(input)
      const text = speech.queue.shift()
      if (text === undefined) throw new Error('fixture: no speech queued for this chunk (call f.speech.next first)')
      return text
    },
    brain: {
      async answer(input) {
        brain.asks.push(input)
        return brainOut()
      },
      async recap(input) {
        brain.recaps.push(input)
        return brainOut()
      },
      async recapTodos(input) {
        brain.todoAsks.push(input)
        const todos = brain.todoLists.shift()
        if (todos === undefined) throw new Error('fixture: no to-do list queued (call f.brain.nextTodos first)')
        return todos
      },
      async recapTopic(input) {
        brain.topicAsks.push(input)
        return `Topics: ${input.callTitle}`
      },
    },
    brainAnswers,
    recapTodos,
    settings,
    missedSeen: memoryMissedSeenStore(),
    chat,
    calendar: {
      async place(userId, event) {
        if (calendar.off) return 'off'
        if (calendar.refuse) throw new Error(calendar.refuse)
        calendar.placed.push({ userId, event })
        return 'placed'
      },
    },
    ring: {
      async ringing({ call, userIds }) {
        rings.push({ kind: 'ringing', callId: call.id, userIds })
      },
      async stopped({ callId, userIds }) {
        rings.push({ kind: 'stopped', callId, userIds })
      },
      async missedSeen(input) {
        seen.push(input)
      },
      async waiting({ call, userIds }) {
        waits.push({ callId: call.id, userIds })
      },
      async meeting({ kind, call, userIds }) {
        meetings.push({ kind, callId: call.id, userIds })
      },
    },
    agendaJudge: async ({ items }) => {
      agenda.asked.push(items)
      return items.map((i) => (agenda.done.has(i.point) ? 'done' : 'not_done'))
    },
    chatImages: { compress: fakeCompressImage },
    privacy: async (viewerId) => testPrivacyView(privacy, directory.people.map((p) => p.id), viewerId),
    interactions: reporter,
    zoneOf: async () => 'Europe/Berlin',
    now: clock.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  }
  const service = createCallsService(deps)
  const user = (userId: string) => ({ kind: 'user' as const, userId })
  return { store, directory, contexts, closed, removed, muted, settings, mail, logged, clock, deps, service, user, speech, transcripts, brain, brainAnswers, recapTodos, chat, calendar, rings, seen, waits, meetings, agenda, privacy, ledger, ledgerState, reporter }
}
