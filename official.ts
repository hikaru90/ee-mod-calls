// Calls as an official module (plan/phase-module-releases.md §10, §11; plan/video-calls.md; on the
// SDK: plan/phase-module-repos.md): built by scripts/module-build into modules-dist/calls/<version>/
// and loaded by the core's module host at boot. Its pages (/calls, /calls/<id>, /calls/<id>/transcript),
// the guests' page outside the shell (/join/<token>) and its endpoints (/api/calls/**) are routes/; the
// call UI is ui/. Everything reaches the core through the SDK context, which tools(ctx) and ports(ctx)
// bind (context.ts) before any request. Its tables live in its own schema mod_calls (schema.ts; adopted
// from the company schema by the host); its approval gate is on the manifest.
// The shell's ring layer (ringing on every page, the incoming-call toast, the call feed `calls.live`
// and this browser's call `calls.presence`) stays in the core ($lib/calls) and reads Calls' published
// client and wire (published/). Calls provides the call button of a DM/channel header as the embed
// `calls.call-button` (embeds/call-button), which Messages places.
// Ports it gives: `calls.scheduler` (Calendar books a call on an event) and `calls.in-call` (the
// company presence's "In a call"), their types in published/ports.ts. It uses Messages'
// `messages.call-contexts` and `messages.call-log` (who may be in a DM/channel call; the call line
// when it is over) and Calendar's `calendar.call-events`, always through ports.
// LiveKit is reached as before, from the env at use time.
// CRM groundwork C0: a call that is over is reported to the core's interaction ledger (interactions.ts);
// start() provides Calls' part of interactions.backfill (every past call), stop() takes it back.
import { defineOfficialModule, interactionsOf, type OfficialModuleContext } from 'eigen-sdk/official'
import type { CallsInCall } from './published/ports'
import { bindCallsContext } from './context'
import { callsManifest } from './manifest'
import { callsSchedulerPort } from './scheduler-port'
import { createCallsTools } from './tools'
import { taskIdOf } from './recap-todos'

const live = () => import('./live')

let undoBackfill: (() => void) | null = null

function ports(ctx: OfficialModuleContext): Record<string, unknown> {
  bindCallsContext(ctx)
  const inCall: CallsInCall = {
    async watcher() {
      const [{ liveCallsHub, liveCallsService }, { InCallWatcher }] = await Promise.all([live(), import('./in-call-watch')])
      const [hub, service] = await Promise.all([liveCallsHub(), liveCallsService()])
      return (onChange) => new InCallWatcher({ hub, service }, onChange)
    },
  }
  return { 'calls.scheduler': callsSchedulerPort(), 'calls.in-call': inCall }
}

export default defineOfficialModule({
  manifest: callsManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindCallsContext(ctx)
    return createCallsTools({
      service: async () => (await live()).liveCallsService(),
      // A recap's to-do taken: the caller's own task, through Memory's tool as them.
      createTask: async (call, title) => taskIdOf(await ctx.registry.execute('memory.create_task', { title }, { principal: call.principal, requestId: call.requestId })),
    })
  },
  ports,
  start: (ctx: OfficialModuleContext) => {
    bindCallsContext(ctx)
    undoBackfill?.()
    undoBackfill = interactionsOf(ctx).provideBackfill(async (scope) => (await live()).liveCallsReporter(ctx).backfill(scope))
  },
  stop: () => {
    undoBackfill?.()
    undoBackfill = null
  },
  lifecycle: {
    // A member left: their own rows in Calls go, as the cascade from "user" took them before (the
    // contract release drops those FKs). Calls they started and what was said in them stay with
    // the company (no FK; shown as "Former member"). A failure throws and blocks the removal (SDK).
    memberRemoved: async (ctx: OfficialModuleContext, { memberId }) => {
      await (await live()).liveForgetMember(ctx, memberId)
    },
  },
})
