<script lang="ts">
  import type { load } from './+page.server'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import { invalidateAll } from 'eigen-sdk/official/ui'
  import { resolve } from 'eigen-sdk/official/ui'
  // The core shell's data (the Assistant switch) is page.data in an island; `data` is the module's own.
  import { page } from 'eigen-sdk/official/ui'
  import { brainClient, callsClient, shownProblemOf } from '../../../../published/client'
  import { readingTurns } from '../../../../ui/format'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import { PageFrame } from 'eigen-sdk/official/ui'
  import { PageHeader } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import BrainRecap from '../../../../ui/brain-recap.svelte'
  import CallRowSummary from '../../../../ui/call-row-summary.svelte'
  import { recapImportHref } from '../../../../ui/recap-import'

  /**
   * A call's transcript (call transcripts, option A): what each person said,
   * merged by time; one speaker in a row is one turn, timed on the call clock
   * (from when someone answered) — with what was written in the call's chat,
   * each line marked "Chat". Only people who were in the call get here.
   */
  let { data }: PageProps<typeof load> = $props()

  const since = $derived(data.call.answeredAt ?? data.segments[0]?.startedAt ?? data.call.startedAt)
  const turns = $derived(readingTurns(data.segments, since, data.chat))
  /** The chat on its own, beside the transcript (wish b012b298): what was written, in order. */
  const chatLines = $derived(turns.filter((t) => t.chat))
  const when = $derived(
    new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' }).format(
      new Date(data.call.answeredAt ?? data.call.startedAt),
    ),
  )
  const live = $derived(
    data.call.state === 'scheduled' ||
      data.call.state === 'ringing' ||
      data.call.state === 'active',
  )
  /** Over, and I switched the Company Brain on in it: the recap is offered (generated only on my click). */
  const recapOffered = $derived(!live && data.call.brain.turnedOnBy.includes(data.me))
  const brainApi = brainClient()

  /** Delete the transcript (wish 872c5e3e; calls.transcript_delete): after the call, for everyone; asks once first. */
  const calls = callsClient()
  let confirmingDelete = $state(false)
  let deleting = $state(false)
  let deleteError = $state<ShownError | null>(null)
  async function deleteTranscript() {
    deleting = true
    deleteError = null
    try {
      await calls.deleteTranscript(data.call.id)
      confirmingDelete = false
      await invalidateAll()
    } catch (err) {
      deleteError = shownProblemOf(err, m.calls_transcript_not_deleted_prefix())
    } finally {
      deleting = false
    }
  }
</script>

{#snippet chatImage(t: (typeof turns)[number])}
  {#if t.image}
    {@const src = `/api/calls/${encodeURIComponent(data.call.id)}/chat/images/${encodeURIComponent(t.image.id)}`}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the chat image route -->
    <a href={src} target="_blank" rel="noopener noreferrer" class="mt-1 block w-fit"
      ><img
        {src}
        alt={t.image.name}
        loading="lazy"
        class="max-h-60 max-w-full rounded-md object-contain"
        data-testid="call-transcript-image"
      /></a
    >
  {/if}
{/snippet}

<svelte:head><title>{docTitle(m.calls_transcript_doc_title({ title: data.call.title }), m.calls_list_title())}</title></svelte:head>

<PageFrame testid="call-transcript">
  <PageHeader title={m.calls_list_transcript()} part="calls" description={`${data.call.title} · ${when}`} />
  <div
    class={[
      'mx-auto flex w-full flex-col gap-4 px-4 pb-10',
      chatLines.length > 0 ? 'max-w-6xl' : 'max-w-3xl',
    ]}
  >
    <a
      href={resolve('/calls')}
      class="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      ><ArrowLeft class="size-4" aria-hidden="true" /> {m.calls_list_title()}</a
    >
    {#if live}
      <p class="text-sm text-muted-foreground" role="status" data-testid="call-transcript-live">
        {m.calls_transcript_still_going()}
      </p>
    {/if}
    {#if !live && data.segments.length > 0}
      <div class="flex flex-wrap items-center gap-2 text-sm" data-testid="call-transcript-delete">
        {#if confirmingDelete}
          <span>{m.calls_transcript_delete_confirm()}</span>
          <button
            type="button"
            class="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700 disabled:opacity-50"
            disabled={deleting}
            data-testid="call-transcript-delete-confirm"
            onclick={deleteTranscript}>{m.calls_transcript_delete()}</button
          >
          <button
            type="button"
            class="rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground"
            disabled={deleting}
            onclick={() => (confirmingDelete = false)}>{m.calls_transcript_cancel()}</button
          >
        {:else}
          <button
            type="button"
            class="rounded-md border px-3 py-1.5 text-muted-foreground hover:text-foreground"
            data-testid="call-transcript-delete-start"
            onclick={() => (confirmingDelete = true)}>{m.calls_transcript_delete_start()}</button
          >
        {/if}
      </div>
      {#if deleteError}
        <ErrorNotice error={deleteError.error} agent={deleteError.agent} attempted="Deleting a call transcript" />
      {/if}
    {/if}
    <!-- The call's one shared recap (round 12-10): shown once written, whoever wrote it. -->
    {#if data.summary !== undefined && (!recapOffered || data.summary !== null)}
      <CallRowSummary callId={data.call.id} recap={data.summary} kind={recapOffered ? 'brain' : 'transcript'} client={brainApi} />
    {:else if !live && !recapOffered && turns.length === 0}
      <p class="text-xs text-muted-foreground" data-testid="calls-summary-none">{m.calls_list_no_transcript()}</p>
    {/if}
    {#if recapOffered && (data.summary === undefined || data.summary === null)}
      <BrainRecap
        callId={data.call.id}
        client={brainApi}
        importHref={(page.data.shell as { assistant?: boolean } | undefined)?.assistant === true ? recapImportHref('', data.call) : null}
      />
    {/if}
    {#if turns.length === 0}
      <p
        class="rounded-xl bg-card p-6 text-center text-sm text-muted-foreground"
        data-testid="call-transcript-empty"
      >
        {m.calls_transcript_empty()}
      </p>
    {:else}
      <div
        class={[
          'grid gap-4',
          chatLines.length > 0 && '@3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:items-start',
        ]}
      >
        <ol
          class="flex flex-col gap-3 rounded-xl bg-card p-4 sm:p-6"
          data-testid="call-transcript-turns"
        >
          {#each turns as t (t.key)}
            <li
              class="grid grid-cols-[3.5rem_1fr] gap-3"
              data-testid="call-transcript-turn"
              data-source={t.chat ? 'chat' : 'speech'}
            >
              <span class="pt-0.5 font-mono text-xs tabular-nums text-muted-foreground">{t.at}</span
              >
              <div class="min-w-0">
                <p class="text-sm font-semibold">
                  {t.speakerName}{#if t.guest}<span
                      class="ml-1.5 text-xs font-normal text-muted-foreground">{m.calls_transcript_guest()}</span
                    >{/if}{#if t.chat}<span
                      class="ml-1.5 text-xs font-normal text-muted-foreground"
                      data-testid="call-transcript-chat">{m.calls_transcript_chat()}</span
                    >{/if}
                </p>
                {@render chatImage(t)}
                {#if t.text}<p class="text-sm whitespace-pre-wrap">{t.text}</p>{/if}
              </div>
            </li>
          {/each}
        </ol>
        {#if chatLines.length > 0}
          <aside
            class="flex flex-col gap-3 rounded-xl bg-card p-4 lg:sticky lg:top-4"
            aria-label={m.calls_transcript_chat_in_call()}
            data-testid="call-transcript-chat-panel"
          >
            <h2 class="text-sm font-semibold">
              {m.calls_transcript_chat()} <span class="font-normal text-muted-foreground">· {chatLines.length}</span>
            </h2>
            <ol class="flex flex-col gap-2.5">
              {#each chatLines as t (t.key)}
                <li class="min-w-0" data-testid="call-transcript-chat-line">
                  <p class="text-xs text-muted-foreground">
                    <span class="font-semibold text-foreground">{t.speakerName}</span>{#if t.guest}
                      · {m.calls_transcript_guest()}{/if} · <span class="font-mono tabular-nums">{t.at}</span>
                  </p>
                  {@render chatImage(t)}
                  {#if t.text}<p class="text-sm whitespace-pre-wrap">{t.text}</p>{/if}
                </li>
              {/each}
            </ol>
          </aside>
        {/if}
      </div>
    {/if}
  </div>
</PageFrame>
