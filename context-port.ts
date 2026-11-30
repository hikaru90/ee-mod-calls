/**
 * Who may be in a call is decided by the context's owner module, never by
 * Calls (plan/video-calls.md §2). For a DM or a channel that is Messages, which
 * provides the ports `messages.call-contexts` and `messages.call-log`
 * (plan/phase-module-releases.md §11; their types are the core's, $lib/ports/messages).
 * A meeting has no owner: its explicit invite list (call_participant rows) is the membership.
 */
import type { ConversationKind, MessagesCallContexts, MessagesCallLog } from '$lib/ports/messages'

export type { ConversationKind }
export type CallContextPort = MessagesCallContexts
export type CallContext = NonNullable<Awaited<ReturnType<CallContextPort['open']>>>
export type CallLogPort = MessagesCallLog
export type CallEnded = Parameters<CallLogPort['callEnded']>[0]
