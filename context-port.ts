/**
 * Who may be in a call is decided by the context's owner module, never by
 * Calls (plan/video-calls.md §2). For a DM or a channel that is Messages, which
 * provides the ports `messages.call-contexts` and `messages.call-log`
 * (plan/phase-module-releases.md §11).
 * A meeting has no owner: its explicit invite list (call_participant rows) is the membership.
 *
 * Calls never imports Messages (plan/phase-module-repos.md R5): the shapes below are what Calls asks of
 * those two ports, the same as Messages' own types (the core's $lib/ports/messages), which satisfy them.
 */

export type ConversationKind = 'channel' | 'dm'

export type CallContext = {
  /** "#general", or the DM's people ("Ann Example, Ben Example"). */
  title: string
  /** Everyone who may be in this conversation's call (the actor included). */
  memberIds: string[]
}

/** `messages.call-contexts`: who may be in a DM/channel call (plan/video-calls.md §2). */
export type CallContextPort = {
  /** The conversation as `actorId` may start a call in it (they may post there), or null — not found and forbidden look the same. */
  open(actorId: string, kind: ConversationKind, contextId: string): Promise<CallContext | null>
  /** Whether the person may be in this conversation's call right now. */
  isMember(userId: string, kind: ConversationKind, contextId: string): Promise<boolean>
}

/** How a DM/channel call ended, for the conversation's history. */
export type CallEnded = {
  callId: string
  contextKind: ConversationKind
  contextId: string
  /** Who started the call (the history line's author). */
  startedBy: string
  outcome: 'ended' | 'missed' | 'declined'
  /** From the first answer to the end, whole seconds; set exactly when answered (`ended`). */
  durationSeconds: number | null
  endedAt: Date
}

/** `messages.call-log`: a finished DM/channel call becomes one call line, once per call. Meetings are not told. */
export type CallLogPort = {
  callEnded(ended: CallEnded): Promise<void>
}
