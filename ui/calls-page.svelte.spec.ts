import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import Fixture from './calls-page.fixture.svelte'

/** Opening the Calls page marks the missed calls as seen (wish 59c52197); so does coming back to its tab. */
let requests: string[]
const feed = { status: 'connecting', calls: [], subscribe: () => () => undefined }
const open = () =>
  render(Fixture, {
    feed: feed as never,
    data: { me: 'me', notConfigured: null, calls: [], transcripts: {}, summaries: {}, people: [] },
  })
const marks = () => requests.filter((r) => r === 'POST /api/calls/missed-seen')

beforeEach(() => {
  requests = []
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${String(input)}`)
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('calls page: missed calls are seen by looking at them', () => {
  it('marks once on opening and again when the tab comes back', async () => {
    open()
    await expect.element(page.getByTestId('calls-new-call')).toBeVisible()
    expect(marks()).toHaveLength(1)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(marks()).toHaveLength(2)
  })
})
