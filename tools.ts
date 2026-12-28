import type { Actor, CallDto, CallsService, ScheduleResult } from './service'
import { z } from 'zod'
import { actsAsMember, toolLocale, type ToolContext, type ToolDescriptor } from 'eigen-sdk/official'
import { MAX_AGENDA_POINTS, MAX_AGENDA_TITLE, MAX_PLANNED_MINUTES } from './agenda'
import { MAX_CHAT_BODY } from './chat'
import { CallsError } from './errors'
import { CALLS_MODULE_ID } from './manifest'

/**
 * calls.* kernel tools. A person acts as themselves (their calls, their
 * conversations); any other principal (the agent) lists and ends only the
 * meetings it started and starts meetings only — it rings people, so
 * calls.start waits on the company's approval mode. No tool hands out a room
 * token: agents never join the media.
 * The rest are a person's own acts in their calls, the same service calls as
 * the New call dialog and the call screen (book a meeting with guests, invite
 * or remove a guest, the Company Brain's switch, sharing one's Brain answer,
 * the recap, the call's chat): a person (or the brain acting as them) only;
 * an agent on its own is refused.
 */

export type CallsToolDeps = {
  service: () => Promise<CallsService>
  /** Memory's memory.create_task, run as the tool's caller (official.ts: ctx.registry). */
  createTask: (ctx: ToolContext, title: string) => Promise<{ taskId: string }>
}

const listInput = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
    include_cancelled: z.boolean().optional().describe('also list meetings that were called off (calls.cancel); left out by default'),
  })
  .strict()
const startInput = z
  .object({
    context_kind: z.enum(['dm', 'channel', 'meeting']),
    context_id: z.string().min(1).optional(),
    user_ids: z.array(z.string().min(1)).max(50).optional(),
    title: z.string().max(200).optional(),
  })
  .strict()
const endInput = z.object({ call_id: z.string().min(1) }).strict()
const callInput = endInput
const recapTodosTakeInput = z
  .object({
    call_id: z.string().min(1),
    todo_ids: z.array(z.uuid()).min(1).max(50).describe('the to-dos to take (calls.recap_todos ids)'),
  })
  .strict()
const emails = z
  .array(z.string().min(3))
  .min(1)
  .max(50)
  .describe('guests’ email addresses (people outside the company)')
const timeZone = z
  .string()
  .min(1)
  .describe('the host’s IANA time zone: the invitation shows times in it')
const agendaPoint = z
  .object({
    id: z.string().min(1).optional().describe('an existing point’s id (keeps its time and tick); leave out for a new point'),
    title: z.string().min(1).max(MAX_AGENDA_TITLE),
    planned_minutes: z.number().int().min(1).max(MAX_PLANNED_MINUTES).optional().describe('the time planned for it'),
  })
  .strict()
const agendaList = z.array(agendaPoint).max(MAX_AGENDA_POINTS)
const toAgenda = (points: z.infer<typeof agendaList>) =>
  points.map((p) => ({ id: p.id, title: p.title, plannedMinutes: p.planned_minutes ?? null }))
const agendaSetInput = z
  .object({ call_id: z.string().min(1), agenda: agendaList.describe('the whole agenda in order (add, rename, reorder, remove in one)') })
  .strict()
const agendaNextInput = z
  .object({
    call_id: z.string().min(1),
    point_id: z.string().min(1).optional().describe('the point to start; leave out for the next one in order'),
  })
  .strict()
const agendaTickInput = z
  .object({ call_id: z.string().min(1), point_id: z.string().min(1), done: z.boolean() })
  .strict()
const scheduleInput = z
  .object({
    user_ids: z
      .array(z.string().min(1))
      .max(50)
      .optional()
      .describe('colleagues to invite (member ids)'),
    guests: emails.optional(),
    title: z.string().max(200).optional(),
    notes: z.string().max(5000).optional().describe('notes for the meeting: they go on its calendar event'),
    starts_at: z
      .string()
      .datetime({ offset: true })
      .optional()
      .describe('ISO time; leave out for now'),
    duration_minutes: z.number().int().positive().optional().describe('default 60'),
    external_url: z
      .string()
      .url()
      .optional()
      .describe('another provider’s call link (Zoom, Teams, Meet …): no room of our own'),
    invite_later: z
      .boolean()
      .optional()
      .describe('call now with nobody invited yet (instant call on our own server): invite people afterwards with calls.invite_guests'),
    time_zone: timeZone,
    agenda: agendaList.optional().describe('the meeting’s agenda points in order (title, planned_minutes)'),
  })
  .strict()
const inviteInput = z
  .object({ call_id: z.string().min(1), guests: emails, time_zone: timeZone })
  .strict()
const inviteMembersInput = z
  .object({
    call_id: z.string().min(1),
    user_ids: z.array(z.string().min(1)).min(1).max(50).describe('colleagues to ring into the call (member ids)'),
  })
  .strict()
const muteInput = z
  .object({
    call_id: z.string().min(1),
    user_id: z.string().min(1).describe('whose microphone to mute: yourself, or (admins) anyone in the call'),
  })
  .strict()
const settingsSetInput = z
  .object({ noise_suppression: z.boolean().describe('false: no microphone in the company’s calls runs noise suppression (echo cancellation stays on)') })
  .strict()
const rescheduleInput = z
  .object({
    call_id: z.string().min(1),
    starts_at: z.string().datetime({ offset: true }).describe('the new start (ISO time)'),
    duration_minutes: z.number().int().positive().describe('the new length in minutes'),
    time_zone: timeZone,
  })
  .strict()
const removeGuestInput = z
  .object({ call_id: z.string().min(1), guest_id: z.string().min(1) })
  .strict()
const brainInput = z.object({ call_id: z.string().min(1), on: z.boolean() }).strict()
const shareInput = z.object({ call_id: z.string().min(1), answer_id: z.string().min(1) }).strict()
const chatPostInput = z
  .object({
    call_id: z.string().min(1),
    body: z.string().min(1).max(MAX_CHAT_BODY).describe('the line to write (plain text)'),
  })
  .strict()
const chatImageInput = z
  .object({
    call_id: z.string().min(1),
    filename: z.string().min(1).max(200),
    mime: z.string().min(1).describe('image/png, image/jpeg, image/gif, image/webp or image/avif'),
    content_base64: z.string().min(1),
  })
  .strict()
const chatImageReadInput = z
  .object({ call_id: z.string().min(1), image_id: z.string().min(1) })
  .strict()

/** Strict standard base64 (the bytes the multipart route receives). */
function decodeBase64(s: string): Uint8Array {
  if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s))
    throw new CallsError('invalid', 'calls_err_base64')
  return new Uint8Array(Buffer.from(s, 'base64'))
}

const chatReadInput = z
  .object({
    call_id: z.string().min(1),
    since: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('read on after this message seq (the last one you have); leave out for the start'),
  })
  .strict()

export function actorOf(ctx: ToolContext): Actor {
  return actsAsMember(ctx.principal)
    ? { kind: 'user', userId: ctx.principal.id }
    : { kind: 'agent', id: ctx.principal.id }
}

/** A person's own act in their call: the agent on its own has none. */
function personOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human')
    throw new CallsError('forbidden', 'calls_err_person_only')
  return ctx.principal.id
}

const invited = (out: unknown) =>
  (out as Partial<ScheduleResult> | undefined)?.invitations?.length ?? 0

const calledWhat = (call: CallDto | undefined) => (call ? call.title : 'a call')

/** A Calls refusal from a tool reads in its caller's language (a person's own, else the company's). */
function inCallersLanguage(tools: ToolDescriptor[]): ToolDescriptor[] {
  return tools.map((tool) => ({
    ...tool,
    handler: async (ctx, input) => {
      try {
        return await tool.handler(ctx, input)
      } catch (err) {
        if (!(err instanceof CallsError)) throw err
        err.message = err.sentence(await toolLocale(ctx))
        throw err
      }
    },
  }))
}

export function createCallsTools(opts: CallsToolDeps): ToolDescriptor[] {
  const { service, createTask } = opts
  return inCallersLanguage([
    {
      name: 'calls.list',
      module: CALLS_MODULE_ID,
      summary:
        'List video calls, newest first: a person’s calls (DMs, channels, meetings), or for the agent the meetings it started. Each with state, people and times; ' +
        'for a person also `summaries`: per ended call they may summarize the summary they made, or null — make one with calls.brain_recap where they switched the Company Brain on, otherwise with calls.transcript_summary (calls with a transcript only) — ' +
        'and `topics`: per call with a summary, the one sentence on what it was about that was written with it (absent for summaries made before topic lines). ' +
        '`missed_seen_at`: when the person last looked at their missed calls (null: never); a missed call that was over by then is seen — calls.mark_missed_seen.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const svc = await service()
        const i = listInput.parse(input)
        const calls = await svc.list(actorOf(ctx), i.limit, { includeCancelled: i.include_cancelled === true })
        if (ctx.principal.kind !== 'human') return { calls }
        const [summaries, seenAt] = await Promise.all([svc.recapsForList(ctx.principal.id, calls), svc.missedSeenAt(ctx.principal.id)])
        return { calls, summaries, topics: await svc.recapTopicsForList(summaries), missed_seen_at: seenAt }
      },
    },
    {
      name: 'calls.mark_missed_seen',
      module: CALLS_MODULE_ID,
      summary:
        'Mark the person’s missed calls as seen, as opening the Calls page does: the number beside Calls no longer counts them. Returns missed_seen_at.',
      auditClass: 'mutate',
      activity: () => 'Marked missed calls as seen',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx) => ({ missed_seen_at: (await (await service()).markMissedSeen(personOf(ctx))).missedSeenAt }),
    },
    {
      name: 'calls.start',
      module: CALLS_MODULE_ID,
      summary:
        'Start a video call: context_kind "meeting" with user_ids to invite (and an optional title), or — for a person — "dm"/"channel" with context_id to ring that conversation. Rings everyone invited.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof startInput>, output: unknown) => {
        const call = (output as { call?: CallDto } | undefined)?.call
        if (call) return `Started a call: ${calledWhat(call)} (${call.participants.length} people)`
        return input.context_kind === 'meeting'
          ? 'Tried to start a meeting'
          : `Tried to start a call in ${input.context_kind} ${input.context_id ?? ''}`.trim()
      },
      inputSchema: startInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = startInput.parse(input)
        const call = await (
          await service()
        ).start(actorOf(ctx), {
          contextKind: i.context_kind,
          contextId: i.context_id ?? null,
          userIds: i.user_ids,
          title: i.title ?? null,
        })
        return { call }
      },
    },
    {
      name: 'calls.end',
      module: CALLS_MODULE_ID,
      summary:
        'End a video call for everyone (only whoever started it may). Everyone still in it is disconnected.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof endInput>, output: unknown) => {
        const call = (output as { call?: CallDto } | undefined)?.call
        return call ? `Ended the call ${calledWhat(call)}` : `Tried to end call ${input.call_id}`
      },
      inputSchema: endInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => ({
        call: await (await service()).end(actorOf(ctx), endInput.parse(input).call_id),
      }),
    },
    {
      name: 'calls.schedule',
      module: CALLS_MODULE_ID,
      summary:
        'Book a meeting — now or later (starts_at), with a duration — with guests by email and/or colleagues, or on another provider’s link. Guests get a personal link by email (returned too, to pass on).',
      auditClass: 'external',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof scheduleInput>, output: unknown) => {
        const call = (output as { call?: CallDto } | undefined)?.call
        return call
          ? `Booked a meeting: ${calledWhat(call)} (${invited(output)} guests)`
          : `Tried to book a meeting${input.title ? `: ${input.title}` : ''}`
      },
      inputSchema: scheduleInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = scheduleInput.parse(input)
        return (await service()).schedule(actorOf(ctx), {
          userIds: i.user_ids,
          guests: i.guests,
          title: i.title ?? null,
          notes: i.notes ?? null,
          startsAt: i.starts_at ? new Date(i.starts_at) : null,
          durationMinutes: i.duration_minutes ?? null,
          externalUrl: i.external_url ?? null,
          inviteLater: i.invite_later,
          timeZone: i.time_zone,
          agenda: i.agenda ? toAgenda(i.agenda) : undefined,
        })
      },
    },
    {
      name: 'calls.invite_guests',
      module: CALLS_MODULE_ID,
      summary:
        'Invite guests by email into a call: a booked meeting you set up, or any live call you are in (a 1:1/DM, a channel, an instant call — they join it now). An address already invited is skipped. Each gets a personal link.',
      auditClass: 'external',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof inviteInput>, output: unknown) =>
        `Invited ${invited(output)} guests to call ${input.call_id}`,
      inputSchema: inviteInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = inviteInput.parse(input)
        return (await service()).inviteGuests(personOf(ctx), i.call_id, {
          guests: i.guests,
          timeZone: i.time_zone,
        })
      },
    },
    {
      name: 'calls.invite_members',
      module: CALLS_MODULE_ID,
      summary:
        'Ring colleagues (members of the company) into a live call you are in — they get the incoming call now and join it with one click. Someone already in the call or ringing is left as they are; someone who declined or left rings again.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof inviteMembersInput>) =>
        `Rang ${input.user_ids.length} colleagues into call ${input.call_id}`,
      inputSchema: inviteMembersInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = inviteMembersInput.parse(input)
        return { call: await (await service()).inviteMembers(personOf(ctx), i.call_id, i.user_ids) }
      },
    },
    {
      name: 'calls.mute',
      module: CALLS_MODULE_ID,
      summary:
        'Mute someone’s microphone in a live call: yourself, or — as an admin — anyone in it. Only they can unmute again.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof muteInput>) => `Muted ${input.user_id} in call ${input.call_id}`,
      inputSchema: muteInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = muteInput.parse(input)
        return (await service()).muteParticipant(personOf(ctx), i.call_id, i.user_id)
      },
    },
    {
      name: 'calls.settings_get',
      module: CALLS_MODULE_ID,
      summary: 'The company’s call settings: noise_suppression (whether microphones in calls run noise suppression).',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx) => {
        const s = await (await service()).settings(personOf(ctx))
        return { noise_suppression: s.noiseSuppression }
      },
    },
    {
      name: 'calls.settings_set',
      module: CALLS_MODULE_ID,
      summary:
        'Admins: switch noise suppression for every microphone in the company’s calls (off when it makes voices sound processed or cut out; echo cancellation always stays on). Calls pick it up on their next join.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof settingsSetInput>) =>
        `Turned noise suppression in calls ${input.noise_suppression ? 'on' : 'off'}`,
      inputSchema: settingsSetInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const i = settingsSetInput.parse(input)
        const s = await (await service()).setNoiseSuppression(personOf(ctx), i.noise_suppression)
        return { noise_suppression: s.noiseSuppression }
      },
    },
    {
      name: 'calls.cancel',
      module: CALLS_MODULE_ID,
      summary:
        'Call off a planned meeting you set up, before anyone joined: it leaves every upcoming list (calls.list leaves it out unless include_cancelled), invited colleagues get a notification and guests an email. A meeting that already started or is over is refused (end it with calls.end).',
      auditClass: 'external',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof callInput>, output: unknown) => {
        const call = (output as { call?: CallDto } | undefined)?.call
        return call ? `Called off the meeting ${calledWhat(call)}` : `Tried to call off meeting ${input.call_id}`
      },
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => (await service()).cancel(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.reschedule',
      module: CALLS_MODULE_ID,
      summary:
        'Move a planned meeting you set up to a new time (starts_at, duration_minutes). Room, people, guests and agenda stay; invited colleagues get a notification, each guest the invitation again with the new time and a new personal link (the old one stops working).',
      auditClass: 'external',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof rescheduleInput>, output: unknown) => {
        const call = (output as { call?: CallDto } | undefined)?.call
        return call ? `Moved the meeting ${calledWhat(call)} to ${input.starts_at}` : `Tried to move meeting ${input.call_id}`
      },
      inputSchema: rescheduleInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = rescheduleInput.parse(input)
        return (await service()).reschedule(personOf(ctx), i.call_id, {
          startsAt: new Date(i.starts_at),
          durationMinutes: i.duration_minutes,
          timeZone: i.time_zone,
        })
      },
    },
    {
      name: 'calls.remove_guest',
      module: CALLS_MODULE_ID,
      summary:
        'Take back a guest’s link to a call you set up or invited them to; a guest in the call is removed from it.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof removeGuestInput>) =>
        `Removed guest ${input.guest_id} from call ${input.call_id}`,
      inputSchema: removeGuestInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = removeGuestInput.parse(input)
        return { call: await (await service()).revokeGuest(personOf(ctx), i.call_id, i.guest_id) }
      },
    },
    {
      name: 'calls.brain_set',
      module: CALLS_MODULE_ID,
      summary:
        'Switch the Company Brain on (a member in the live call) or off (anyone in it) in a call. Everyone in the call sees it; it only listens.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof brainInput>) =>
        `Switched the Company Brain ${input.on ? 'on' : 'off'} in call ${input.call_id}`,
      inputSchema: brainInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = brainInput.parse(input)
        return { call: await (await service()).setBrain(personOf(ctx), i.call_id, i.on) }
      },
    },
    {
      name: 'calls.transcription_set',
      module: CALLS_MODULE_ID,
      summary:
        'Turn the transcription of a whole live call you are in off (no microphone in it is transcribed, whatever each person’s own switch says) or back on. Everyone in the call sees it is off and who turned it off.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof brainInput>) =>
        `Turned the transcription of call ${input.call_id} ${input.on ? 'on' : 'off'}`,
      inputSchema: brainInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = brainInput.parse(input)
        return { call: await (await service()).setCallTranscription(personOf(ctx), i.call_id, i.on) }
      },
    },
    {
      name: 'calls.transcript_read',
      module: CALLS_MODULE_ID,
      summary:
        'Read a call’s transcript with its chat, merged by time: who said or wrote what, and when (`segments`, `chat`). Only for someone who joined the call; the shared recap of it is calls.recap_get.',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).transcript(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.transcript_delete',
      module: CALLS_MODULE_ID,
      summary:
        'Delete the transcript of a call that is over, for everyone (only someone who was in the call may). What was said is gone; the call’s chat stays.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: (input: z.infer<typeof callInput>) => `Deleted the transcript of call ${input.call_id}`,
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).deleteTranscript(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.brain_share_answer',
      module: CALLS_MODULE_ID,
      summary:
        'Share one of your own Company Brain answers in a call with the colleagues in it (labelled: the Brain, asked by you).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof shareInput>) =>
        `Shared a Company Brain answer with call ${input.call_id}`,
      inputSchema: shareInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = shareInput.parse(input)
        return {
          call: await (await service()).shareBrainAnswer(personOf(ctx), i.call_id, i.answer_id),
        }
      },
    },
    {
      name: 'calls.brain_recap',
      module: CALLS_MODULE_ID,
      summary:
        'After a call, for whoever switched the Company Brain on: writes the call’s recap (what happened, takeaways, to-dos) from its whole transcript — the one shared recap of the call that every company member reads (calls.recap_get; a DM call’s: its participants only). ' +
        'To import it into the brain: first list what you would save — notes (memory.capture_thought), tasks (memory.create_task, or tasks.assign for a colleague) and their project (memory.create_project for a new one) — and save only after the person says OK.',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).brainRecap(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.transcript_summary',
      module: CALLS_MODULE_ID,
      summary:
        'After a call you were in that has a transcript: writes (or rewrites) the call’s recap from its whole transcript and chat — what happened, takeaways, to-dos. One shared recap per call, read by every company member (calls.recap_get, calls.list summaries); a DM call’s stays with its participants.',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).transcriptSummary(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.recap_get',
      module: CALLS_MODULE_ID,
      summary:
        'Read a call’s shared recap (what happened, takeaways, to-dos): every company member may read it; a DM call’s only its participants. `recap` null: none written yet (calls.transcript_summary writes it).',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).callRecap(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.recap_todos',
      module: CALLS_MODULE_ID,
      summary:
        'The to-dos of a call’s shared recap (for whoever may read the recap, calls.recap_get), read out of it on the first ask and kept: each with `taken` null (free), "me" (my task, `taskId`) or "other" (someone made a task of it). Take them with calls.recap_todos_take.',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) =>
        (await service()).recapTodos(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.recap_todos_take',
      module: CALLS_MODULE_ID,
      summary:
        'Take to-dos of a call’s shared recap (calls.recap_todos ids): each becomes the person’s own task (memory.create_task as them; tasks.assign hands one on). One someone already took is skipped and listed in `alreadyTaken`.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof recapTodosTakeInput>, output: unknown) => {
        const n = (output as { taken?: unknown[] } | undefined)?.taken?.length ?? input.todo_ids.length
        return `Took ${n} to-do${n === 1 ? '' : 's'} of a call’s summary as tasks`
      },
      inputSchema: recapTodosTakeInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = recapTodosTakeInput.parse(input)
        return (await service()).takeRecapTodos(personOf(ctx), i.call_id, i.todo_ids, (title) => createTask(ctx, title))
      },
    },
    {
      name: 'calls.agenda_read',
      module: CALLS_MODULE_ID,
      summary:
        'Read a call’s agenda (during or after it): its points in order (planned minutes, done or not, ticked by whom or by the transcript) and the segments — each point that ran with its start, end and seconds spent, in the order they ran.',
      auditClass: 'read',
      inputSchema: callInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => (await service()).agenda(personOf(ctx), callInput.parse(input).call_id),
    },
    {
      name: 'calls.agenda_set',
      module: CALLS_MODULE_ID,
      summary:
        'Set the agenda of a call that is not over (booked or running): the whole list in order — add, rename, reorder or remove points; a point passed with its id keeps its time and tick. Everyone in the call sees it.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof agendaSetInput>) =>
        `Set the agenda of call ${input.call_id} (${input.agenda.length} points)`,
      inputSchema: agendaSetInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = agendaSetInput.parse(input)
        return { call: await (await service()).setAgenda(personOf(ctx), i.call_id, toAgenda(i.agenda)) }
      },
    },
    {
      name: 'calls.agenda_next',
      module: CALLS_MODULE_ID,
      summary:
        'In a live call you are in: the time cut — the running agenda point ends now and the next one (or point_id) starts its stopwatch. Everyone in the call sees it; the time per point is kept.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof agendaNextInput>) => `Started the next agenda point in call ${input.call_id}`,
      inputSchema: agendaNextInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = agendaNextInput.parse(input)
        return { call: await (await service()).agendaNext(personOf(ctx), i.call_id, i.point_id) }
      },
    },
    {
      name: 'calls.agenda_tick',
      module: CALLS_MODULE_ID,
      summary:
        'Tick an agenda point of a call that is not over done, or untick it (done: false) — an unticked point is never ticked again from the transcript.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof agendaTickInput>) =>
        `${input.done ? 'Ticked' : 'Unticked'} an agenda point in call ${input.call_id}`,
      inputSchema: agendaTickInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = agendaTickInput.parse(input)
        return { call: await (await service()).agendaTick(personOf(ctx), i.call_id, i.point_id, i.done) }
      },
    },
    {
      name: 'calls.chat_post',
      module: CALLS_MODULE_ID,
      summary:
        'Write a line in the chat of a live call you are in (members and guests in the call read it; it stays with the call’s transcript).',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof chatPostInput>) =>
        `Wrote in the chat of call ${input.call_id}`,
      inputSchema: chatPostInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = chatPostInput.parse(input)
        return { message: await (await service()).postChat(personOf(ctx), i.call_id, i.body) }
      },
    },
    {
      name: 'calls.chat_post_image',
      module: CALLS_MODULE_ID,
      summary:
        'Paste an image (content_base64, a raster type, at most 25 MB; it is shrunk to a 2560 px long edge, WebP) as a line in the chat of a live call you are in; everyone in the call sees it.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof chatImageInput>) =>
        `Pasted an image in the chat of call ${input.call_id}`,
      inputSchema: chatImageInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = chatImageInput.parse(input)
        return {
          message: await (
            await service()
          ).postChatImage(personOf(ctx), i.call_id, {
            name: i.filename,
            mime: i.mime,
            bytes: decodeBase64(i.content_base64),
          }),
        }
      },
    },
    {
      name: 'calls.chat_image',
      module: CALLS_MODULE_ID,
      summary:
        'Open an image of a call’s chat you may read (a line’s image.id from calls.chat_read): its type and content_base64.',
      auditClass: 'read',
      inputSchema: chatImageReadInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = chatImageReadInput.parse(input)
        const img = await (await service()).chatImage(personOf(ctx), i.call_id, i.image_id)
        return { mime: img.mime, content_base64: Buffer.from(img.bytes).toString('base64') }
      },
    },
    {
      name: 'calls.chat_read',
      module: CALLS_MODULE_ID,
      summary:
        'Read the chat of a call you are in or were in, in order (guests marked; a pasted image is a line with image, opened with calls.chat_image); since = the last seq you have, to read on. hasMore: read again from the last seq.',
      auditClass: 'read',
      inputSchema: chatReadInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => {
        const i = chatReadInput.parse(input)
        return (await service()).chat(personOf(ctx), i.call_id, i.since)
      },
    },
  ])
}
