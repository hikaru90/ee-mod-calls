import { error, redirect } from '@sveltejs/kit'
import { readerLocale } from 'eigen-sdk/official'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'

/**
 * /calls/[id]: the call page — a call's own tab, full-screen without the app
 * shell (`shell.callTab`, lifted into the core's page data by the page host). The call as I may see it (membership checked by the Calls
 * service; a call I may not see is "not found"). Joining — accept, token,
 * room — happens in the browser.
 */
export const load = (async ({ locals, params, parent, request }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const { liveCallsService } = await import('../../../live')
  const { CallsError } = await import('../../../index')
  try {
    return { shell: { callTab: true }, me: locals.user.id, call: await (await liveCallsService()).get(locals.user.id, params.id) }
  } catch (err) {
    if (err instanceof CallsError && err.code === 'not_found') throw error(404, err.sentence(await readerLocale({ request, locals })))
    throw err
  }
}) satisfies PageServerLoad
