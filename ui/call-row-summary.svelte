<script lang="ts">
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import type { BrainClient } from '../published/client'
  import { shownProblemOf } from '../published/client'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import { m } from './m'
  import { boldRuns } from './format'
  import RecapTodos from './recap-todos.svelte'
  import { recapTodosClient, type RecapTodosClient } from './recap-todos-client'

  /**
   * A /calls row's summary (wish 397dfda6): for whoever switched the Company
   * Brain on in the call, "Make summary" writes the recap of what it heard
   * (calls.brain_recap, kept for them) and the row shows it from then on —
   * collapsed under "Summary". Only they see it. `kind` 'transcript' (wish
   * 8dc2591e): anyone else who was in a call with a transcript summarizes the
   * whole transcript (calls.transcript_summary).
   */
  let {
    callId,
    recap: initial,
    kind = 'brain',
    client,
    todosClient = recapTodosClient(),
  }: {
    callId: string
    recap: string | null
    kind?: 'brain' | 'transcript'
    client: Pick<BrainClient, 'brainRecap' | 'transcriptSummary'>
    /** "To-dos übernehmen" under the open summary. */
    todosClient?: RecapTodosClient
  } = $props()

  // svelte-ignore state_referenced_locally
  let recap = $state<string | null>(initial)
  let open = $state(false)
  let busy = $state(false)
  let problem = $state<ShownError | null>(null)

  async function make() {
    busy = true
    problem = null
    try {
      recap = kind === 'brain' ? await client.brainRecap(callId) : await client.transcriptSummary(callId)
      open = true
    } catch (err) {
      problem = shownProblemOf(err)
    } finally {
      busy = false
    }
  }
</script>

<div class="flex w-full flex-col gap-2" data-testid="calls-summary">
  {#if recap}
    <button
      type="button"
      class="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      aria-expanded={open}
      data-testid="calls-summary-toggle"
      onclick={() => (open = !open)}
      ><Sparkles class="size-3.5" aria-hidden="true" />{open ? m.calls_row_hide_summary() : m.calls_row_summary()}</button
    >
    {#if open}
      <p
        class="rounded-lg bg-foreground/[0.04] p-3 text-sm whitespace-pre-wrap"
        data-testid="calls-summary-text"
      >{#each boldRuns(recap) as run, i (i)}{#if run.bold}<strong>{run.text}</strong>{:else}{run.text}{/if}{/each}</p>
      <p class="text-xs text-muted-foreground">
        {kind === 'brain' ? m.calls_row_from_brain() : m.calls_row_from_transcript()}
      </p>
      <RecapTodos {callId} client={todosClient} />
    {/if}
  {:else}
    <button
      type="button"
      class="inline-flex h-7 w-fit items-center gap-1 rounded-full bg-foreground/[0.06] px-2.5 text-xs font-medium hover:bg-foreground/[0.1] disabled:opacity-50"
      disabled={busy}
      data-testid="calls-summary-make"
      onclick={make}
      ><Sparkles class="size-3.5" aria-hidden="true" />{busy
        ? m.calls_row_writing()
        : m.calls_row_make_summary()}</button
    >
  {/if}
  {#if problem}
    <ErrorNotice
      testid="calls-summary-problem"
      error={problem.error}
      agent={problem.agent}
      attempted={kind === 'brain' ? 'Writing the Company Brain summary of a call' : 'Writing the summary of a call'}
    />
  {/if}
</div>
