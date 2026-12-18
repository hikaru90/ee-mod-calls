import type { Locale } from 'eigen-sdk/official'
import { callsErrorMessages, type CallsErrorKey } from './error-messages'

/**
 * Every refusal the Calls module gives, typed. `not_configured` is the one
 * the UI shows as "Calls are not set up on this server" (LiveKit env missing).
 * `unavailable`: a part of the call that needs something else the server has
 * not set up (speech to text for transcripts); the call itself works.
 */
export type CallsErrorCode = 'not_found' | 'forbidden' | 'invalid' | 'conflict' | 'not_configured' | 'unavailable'

/**
 * A refusal names its sentence by key (./error-messages.ts); `message` is the English one (logs,
 * specs) and `sentence(locale)` says it in the reader's language at each boundary.
 */
export class CallsError extends Error {
  constructor(
    readonly code: CallsErrorCode,
    readonly key: CallsErrorKey,
    readonly params?: Record<string, string | number>,
  ) {
    super(callsErrorMessages.t(key, 'en', params))
    this.name = 'CallsError'
  }

  sentence(locale: Locale): string {
    return callsErrorMessages.t(this.key, locale, this.params)
  }
}

export const CALLS_NOT_SET_UP = 'Calls are not set up on this server'
