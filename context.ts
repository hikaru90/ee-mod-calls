import type { OfficialModuleContext } from 'eigen-sdk/official'

/**
 * The context the core's module host gave this module (official.ts binds it when the host asks for
 * the tools or the ports, before any request). Route files get a request event, not a context, so
 * the live wiring (live.ts) reads it here; the module's own bundle shares this one binding. Unbound =
 * loud failure, never a stand-in (a page served before the module loaded, or a spec that wires none).
 */
let bound: OfficialModuleContext | null = null

export function bindCallsContext(ctx: OfficialModuleContext): void {
  bound = ctx
}

export function callsContext(): OfficialModuleContext {
  if (!bound) throw new Error('calls: the module context is not bound (the core’s module host binds it when it loads the module)')
  return bound
}
