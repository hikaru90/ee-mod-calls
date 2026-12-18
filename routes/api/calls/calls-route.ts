import type { CallsService } from '../../../service'
import { json } from '@sveltejs/kit'
import {
  emptyReplyNextSteps,
  emptyReplySentence,
  findEmptyReplyError,
  pageHost,
  pageRefusal,
  readerLocale,
  type Locale,
} from 'eigen-sdk/official'
import { callsErrorMessages } from '../../../error-messages'
import { CallsError } from '../../../errors'
import { callsErrorStatus } from '../../../http'

/**
 * The /api/calls/* handlers' wrapper: signed-in only, the live service, and
 * every refusal in the one error shape (`{ error, agent }`, plus `code` for a
 * CallsError — the client decides by the code, never by the wording). The
 * sentence is the CallsError's own, in the reader's language (readerLocale),
 * else the failure's message;
 * `attempted` says in words what the route was doing. Anything that is not a
 * CallsError is a logged 500.
 */

/** What a route reads its reader's language from (SvelteKit's RequestEvent has both). */
export type CallsRouteEvent = { request: Request; locals: { user?: { id: string } | null } }

const sentence = (locale: Locale) => (err: unknown) =>
  err instanceof CallsError ? err.sentence(locale) : err instanceof Error ? err.message : String(err)

function failure(err: unknown, attempted: string, locale: Locale, headers?: Record<string, string>): Response {
  // The model wrote nothing usable (cut at its length limit, filtered, empty): say why, in a sentence.
  const empty = findEmptyReplyError(err)
  if (empty) {
    const report = pageHost().errorReport(empty, {
      attempted,
      plain: () => emptyReplySentence(empty.emptyCause),
      nextSteps: emptyReplyNextSteps(empty.emptyCause),
    })
    return json(report, { status: 502, headers })
  }
  const report = pageHost().errorReport(err, { attempted, plain: sentence(locale) })
  if (err instanceof CallsError) {
    return json({ ...report, code: err.code }, { status: callsErrorStatus(err), headers })
  }
  return json(report, { status: 500, headers })
}

/** 401 for a signed-out request to a member route. */
export async function signInFirst(attempted: string, event: CallsRouteEvent): Promise<Response> {
  const sentence = callsErrorMessages.t('calls_err_sign_in_first', await readerLocale(event))
  return json(pageRefusal(sentence, { attempted }), { status: 401 })
}

export async function callsRoute(
  attempted: string,
  event: CallsRouteEvent,
  service: () => Promise<CallsService>,
  run: (userId: string, service: CallsService) => Promise<unknown>,
): Promise<Response> {
  const user = event.locals.user
  if (!user) return signInFirst(attempted, event)
  try {
    const out = await run(user.id, await service())
    return out instanceof Response ? out : json(out ?? { ok: true })
  } catch (err) {
    if (!(err instanceof CallsError)) console.error('[calls] request failed', err)
    return failure(err, attempted, await readerLocale(event))
  }
}

/**
 * The public guest routes (/api/calls/guest/[token]/*): no session — the
 * unguessable link token is the proof, checked by the service. Same error
 * shape; never cached.
 */
export async function guestRoute(
  attempted: string,
  event: CallsRouteEvent,
  service: () => Promise<CallsService>,
  run: (service: CallsService) => Promise<unknown>,
): Promise<Response> {
  const headers = { 'cache-control': 'no-store' }
  try {
    const out = await run(await service())
    return out instanceof Response ? out : json(out, { headers })
  } catch (err) {
    if (!(err instanceof CallsError)) console.error('[calls] guest request failed', err)
    return failure(err, attempted, await readerLocale(event), headers)
  }
}
