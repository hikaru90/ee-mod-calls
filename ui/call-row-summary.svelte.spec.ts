import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import CallRowSummary from './call-row-summary.svelte'

describe('call-row-summary.svelte (wish 397dfda6)', () => {
  it('offers "Make summary" and shows the summary it made', async () => {
    const brainRecap = vi.fn(async () => 'Decided: ship it.')
    render(CallRowSummary, { callId: 'c1', recap: null, client: { brainRecap, transcriptSummary: vi.fn() } })
    await page.getByTestId('calls-summary-make').click()
    expect(brainRecap).toHaveBeenCalledWith('c1')
    await expect
      .element(page.getByTestId('calls-summary-text'))
      .toHaveTextContent('Decided: ship it.')
  })

  it('shows a kept summary without asking again', async () => {
    const brainRecap = vi.fn(async () => 'x')
    render(CallRowSummary, { callId: 'c1', recap: 'Kept summary.', client: { brainRecap, transcriptSummary: vi.fn() } })
    await page.getByTestId('calls-summary-toggle').click()
    await expect.element(page.getByTestId('calls-summary-text')).toHaveTextContent('Kept summary.')
    await expect.element(page.getByTestId('calls-summary-make')).not.toBeInTheDocument()
    expect(brainRecap).not.toHaveBeenCalled()
  })

  it('a call where I did not switch the Brain on: "Make summary" summarizes the whole transcript (wish 8dc2591e)', async () => {
    const brainRecap = vi.fn(async () => 'x')
    const transcriptSummary = vi.fn(async () => 'Discussed: the offer.')
    render(CallRowSummary, { callId: 'c2', recap: null, kind: 'transcript', client: { brainRecap, transcriptSummary } })
    await page.getByTestId('calls-summary-make').click()
    expect(transcriptSummary).toHaveBeenCalledWith('c2')
    expect(brainRecap).not.toHaveBeenCalled()
    await expect.element(page.getByTestId('calls-summary-text')).toHaveTextContent('Discussed: the offer.')
    await expect.element(page.getByText('Call recap from the transcript · shared with the team (a direct-message call’s: with its people)')).toBeInTheDocument()
  })
})
