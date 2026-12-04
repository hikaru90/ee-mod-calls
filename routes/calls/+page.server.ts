import { redirect } from '@sveltejs/kit'
import { CALLS_DEPENDENCY } from '$lib/calls/format'
import type { PageServerLoad } from '$lib/module-kit/types'

/**
 * /calls (plan/video-calls.md §3): my recent calls (who, when, how long,
 * missed / declined, a Transcript link where one was kept), live calls to
 * rejoin, and the company's people for
 * "New meeting" (every member may start one — owner decision 6). Whether the
 * server has LiveKit is stated plainly (`notConfigured`), never hidden.
 */
export const load = (async ({ locals, depends, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  // The page's invalidate(CALLS_DEPENDENCY) reruns only this load (the island host's invalidate).
  depends(CALLS_DEPENDENCY)
  const { liveCallsService } = await import('../../live')
  const { CallsError, livekitConfig } = await import('../../index')
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  const { avatarUrl, isAvatarSha } = await import('$lib/profile/profile')

  let notConfigured: string | null = null
  try {
    livekitConfig(process.env)
  } catch (err) {
    if (!(err instanceof CallsError) || err.code !== 'not_configured') throw err
    notConfigured = err.message
  }

  const service = await liveCallsService()
  const [calls, members] = await Promise.all([service.list({ kind: 'user', userId: locals.user.id }), dbMemberStore.listMembers()])
  return {
    me: locals.user.id,
    notConfigured,
    calls,
    /** Transcript segments per call I was in (a Transcript link where there are any). */
    transcripts: await service.transcriptCounts(locals.user.id, calls),
    /** Per call I may summarize (I switched the Company Brain on): my kept summary, or null — "Make summary". */
    summaries: await service.recapsForList(locals.user.id, calls),
    people: members.map((m) => ({
      id: m.id,
      name: m.name.trim() || m.email,
      email: m.email,
      image: isAvatarSha(m.avatarSha256) ? avatarUrl(m.avatarSha256) : null,
    })),
  }
}) satisfies PageServerLoad
