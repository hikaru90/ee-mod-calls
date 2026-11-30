// Calls as an official module (plan/phase-module-releases.md §10, §11; plan/video-calls.md): built by
// scripts/module-build into modules-dist/calls/<version>/ and loaded by the core's module host at boot.
// Its pages (/calls, /calls/<id>, /calls/<id>/transcript), the guests' page outside the shell
// (/join/<token>) and its endpoints (/api/calls/**) are routes/; the call UI is ui/. Its tables stay
// in the core's schema (src/lib/server/db/calls.schema.ts); its approval gate is on the manifest.
// The shell's call layer (ringing on every page, the Messages call button, the call line) stays in
// the core ($lib/calls) and talks to it over /api/calls.
// Ports it gives the core: `calls.scheduler` (Calendar books a call on an event) and `calls.in-call`
// (the company presence's "In a call"). It uses Messages' `messages.call-contexts` and
// `messages.call-log` (who may be in a DM/channel call; the call line when it is over).
// LiveKit is reached as before, from the env at use time.
import type { CallsInCall } from '$lib/ports/calls'
import { callsManifest } from './manifest'
import { callsSchedulerPort } from './scheduler-port'
import { createCallsTools } from './tools'

function ports(): Record<string, unknown> {
  const inCall: CallsInCall = {
    async watcher() {
      const [{ liveCallsHub, liveCallsService }, { InCallWatcher }] = await Promise.all([
        import('./live'),
        import('./in-call-watch'),
      ])
      const [hub, service] = await Promise.all([liveCallsHub(), liveCallsService()])
      return (onChange) => new InCallWatcher({ hub, service }, onChange)
    },
  }
  return { 'calls.scheduler': callsSchedulerPort(), 'calls.in-call': inCall }
}

export default {
  manifest: callsManifest,
  tools: () => createCallsTools({ service: async () => (await import('./live')).liveCallsService() }),
  ports,
}
