/**
 * The Calls page shows the missed calls, so they are seen (wish 59c52197; calls.mark_missed_seen over
 * /api/calls/missed-seen) — only while somebody can see it: a page in a background tab marks nothing.
 * A failure leaves the sidebar's number as it was; it is logged, the page itself works.
 */
export async function markMissedSeen(
  visible: () => boolean = () => document.visibilityState === 'visible',
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<void> {
  if (!visible()) return
  try {
    const res = await fetchFn('/api/calls/missed-seen', { method: 'POST', headers: { 'content-type': 'application/json' } })
    if (!res.ok) throw new Error(`POST /api/calls/missed-seen answered ${res.status}: ${await res.text()}`)
  } catch (err) {
    console.error('[calls] marking missed calls as seen failed', err)
  }
}
