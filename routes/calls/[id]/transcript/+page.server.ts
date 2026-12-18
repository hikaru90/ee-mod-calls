import { error, redirect } from '@sveltejs/kit'
import { readerLocale } from 'eigen-sdk/official'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'

/**
 * /calls/[id]/transcript: a call's transcript, merged by time — for people
 * who were in the call (the Calls service decides: a call I may not see is
 * "not found"; one I may see but never joined is refused).
 */
export const load = (async ({ locals, params, parent, request }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const { liveCallsService } = await import('../../../../live')
  const { CallsError } = await import('../../../../index')
  try {
    const service = await liveCallsService()
    const view = await service.transcript(locals.user.id, params.id)
    /** My kept summary of the whole transcript (wish 8dc2591e), or null; absent: none offered. */
    const summaries = await service.recapsForList(locals.user.id, [view.call])
    return { me: locals.user.id, ...view, summary: params.id in summaries ? summaries[params.id]! : undefined }
  } catch (err) {
    if (err instanceof CallsError && err.code === 'not_found') throw error(404, err.sentence(await readerLocale({ request, locals })))
    if (err instanceof CallsError && err.code === 'forbidden') throw error(403, err.sentence(await readerLocale({ request, locals })))
    throw err
  }
}) satisfies PageServerLoad
