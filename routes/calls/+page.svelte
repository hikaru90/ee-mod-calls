<script lang="ts">
  import type { load } from './+page.server'
  import CalendarClock from '@lucide/svelte/icons/calendar-clock'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import FileText from '@lucide/svelte/icons/file-text'
  import Hash from '@lucide/svelte/icons/hash'
  import ListChecks from '@lucide/svelte/icons/list-checks'
  import PhoneIncoming from '@lucide/svelte/icons/phone-incoming'
  import PhoneMissed from '@lucide/svelte/icons/phone-missed'
  import PhoneOutgoing from '@lucide/svelte/icons/phone-outgoing'
  import Users from '@lucide/svelte/icons/users'
  import Video from '@lucide/svelte/icons/video'
  import { onDestroy, onMount } from 'svelte'
  import { invalidate } from 'eigen-sdk/official/ui'
  import { resolve } from 'eigen-sdk/official/ui'
  import { browserPresenceChannel, CallPresence } from 'eigen-sdk/official/ui'
  import { openCallTab, reserveCallTab } from '../../published/call-tab'
  import {
    CallRequestError,
    brainClient,
    callsClient,
    meetingsClient,
    problemOf,
    shownProblemOf,
    type CallDto,
    type ScheduleCall,
    type ScheduleResult,
  } from '../../published/client'
  import { CALLS_DEPENDENCY, historyOf } from '../../ui/format'
  import { markMissedSeen } from '../../ui/missed-seen'
  import { getLiveCalls } from 'eigen-sdk/official/ui'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import { PageFrame } from 'eigen-sdk/official/ui'
  import { PageHeader } from 'eigen-sdk/official/ui'
  import { Badge, Button, Heading } from 'eigen-sdk/official/ui'
  import { Dialog } from 'eigen-sdk/official/ui'
  import { UserAvatar } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import CallNowButton from '../../ui/call-now-button.svelte'
  import CallRowSummary from '../../ui/call-row-summary.svelte'
  import MeetingAgenda from '../../ui/meeting-agenda.svelte'
  import MeetingGuests from '../../ui/meeting-guests.svelte'
  import NewCallForm from '../../ui/new-call-form.svelte'

  /**
   * /calls (plan/video-calls.md §3): live calls to join or rejoin (from the
   * layout's call feed), upcoming meetings, my recent calls, and New call —
   * guests by email first (proposal 844bab56), colleagues, now or later,
   * or another provider's link. Every call of our own opens in its own tab
   * (call-tab.ts); a call on another provider opens that provider's link.
   * The host manages guests (withdraw a link, invite more) from the call's row.
   */
  let { data }: PageProps<typeof load> = $props()

  const liveCalls = getLiveCalls()
  // Which call this browser is in, across its tabs: a BroadcastChannel (call-presence.svelte.ts), so this
  // island's own listener sees the same as the nucleus layout's; connected on mount, closed on destroy.
  const presence = new CallPresence()
  const client = callsClient()
  const brainApi = brainClient()

  const isLive = (c: CallDto) =>
    c.state === 'scheduled' || c.state === 'ringing' || c.state === 'active'
  /** The clock for "upcoming" (ticks each half minute; a booked meeting moves to Live now when it opens). */
  let nowMs = $state(Date.now())
  const OPENS_EARLY_MS = 15 * 60_000
  const upcomingCall = (c: CallDto) =>
    c.state === 'scheduled' &&
    c.scheduledStart !== null &&
    new Date(c.scheduledStart).getTime() - OPENS_EARLY_MS > nowMs
  // The feed is the truth once it is up; until then the load's live calls.
  const liveAll = $derived(
    liveCalls.status === 'live' ? liveCalls.calls : data.calls.filter(isLive),
  )
  const live = $derived(liveAll.filter((c) => !upcomingCall(c)))
  const upcoming = $derived(
    liveAll
      .filter(upcomingCall)
      .sort((a, b) => (a.scheduledStart ?? '').localeCompare(b.scheduledStart ?? '')),
  )
  const recent = $derived(data.calls.filter((c) => !isLive(c)))
  const others = $derived(data.people.filter((p) => p.id !== data.me))

  /** Join / Rejoin: the call's tab (focused when it is open already). One call at a time across tabs. */
  let joinError = $state<ShownError | null>(null)
  function joinCall(c: CallDto) {
    joinError = null
    if (c.externalUrl) {
      window.open(c.externalUrl, '_blank', 'noopener')
      return
    }
    const current = presence.current
    if (current && current.id !== c.id) {
      joinError = {
        error: m.calls_list_already_in_call_join({ title: current.title }),
        agent: null,
      }
      return
    }
    try {
      openCallTab(c.id)
    } catch (err) {
      joinError = shownProblemOf(err)
    }
  }
  const conversationHref = (c: CallDto) =>
    `${resolve('/messages')}?c=${encodeURIComponent(c.contextId ?? '')}`

  const dayFmt = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
  const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' })
  function when(iso: string): string {
    const d = new Date(iso)
    const today = new Date()
    const yesterday = new Date(today.getTime() - 86_400_000)
    const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
    const day = same(d, today)
      ? m.calls_list_today()
      : same(d, yesterday)
        ? m.calls_list_yesterday()
        : dayFmt.format(d)
    return `${day}, ${timeFmt.format(d)}`
  }
  const inRoom = (c: CallDto) => c.participants.filter((p) => p.inRoom).length

  // A live call that ended (it left the feed): reload the history so it shows up there.
  let liveIds = new Set<string>()
  let unsubscribe = () => {}
  let clock: ReturnType<typeof setInterval> | undefined
  // The missed calls below are seen now, also one that is missed while this page is open (wish 59c52197).
  const onVisible = () => void markMissedSeen()
  onMount(() => {
    void markMissedSeen()
    document.addEventListener('visibilitychange', onVisible)
    presence.connect(browserPresenceChannel)
    clock = setInterval(() => (nowMs = Date.now()), 30_000)
    openAgendaFromLink()
    liveIds = new Set(liveCalls.calls.map((c) => c.id))
    unsubscribe = liveCalls.subscribe(() => {
      const now = new Set(liveCalls.calls.map((c) => c.id))
      const ended = [...liveIds].some((id) => !now.has(id))
      liveIds = now
      if (ended) void invalidate(CALLS_DEPENDENCY).then(() => markMissedSeen())
    })
  })
  onDestroy(() => {
    unsubscribe()
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    presence.close()
    clearInterval(clock)
  })

  // ── New call ─────────────────────────────────────────────────────────────
  let newOpen = $state(false)
  /** Bumped per opening: the form starts empty each time. */
  let newKey = $state(0)

  function openNew() {
    newKey++
    newOpen = true
  }

  /**
   * The form's submit (proposal 844bab56). A call of our own that starts now
   * opens its tab in the submit itself (popup blockers) — refused while I am
   * in another call; booked calls and calls on another provider open no tab.
   */
  async function scheduleCall(input: ScheduleCall): Promise<ScheduleResult> {
    const startsNow = input.startsAt === null && input.externalUrl === null
    let tab: ReturnType<typeof reserveCallTab> | null = null
    if (startsNow) {
      const current = presence.current
      if (current) {
        throw new CallRequestError({
          kind: 'failed',
          message: m.calls_list_already_in_call_start({ title: current.title }),
          agent: null,
        })
      }
      try {
        tab = reserveCallTab()
      } catch (err) {
        throw new CallRequestError(problemOf(err))
      }
    }
    try {
      const out = await client.schedule(input)
      tab?.show(out.call.id)
      void invalidate(CALLS_DEPENDENCY)
      return out
    } catch (err) {
      tab?.cancel()
      throw new CallRequestError(problemOf(err))
    }
  }

  // ── Guests of a meeting I set up ─────────────────────────────────────────
  let guestsOf = $state<CallDto | null>(null)
  const hosting = (c: CallDto) => c.startedBy === data.me && c.scheduledEnd !== null
  /** A planned meeting I set up that nobody joined yet: I may call it off (calls.cancel). */
  const cancellable = (c: CallDto) =>
    hosting(c) && c.state === 'scheduled' && !c.participants.some((p) => p.joinedAt !== null)
  const meetings = meetingsClient()
  let cancelOf = $state<CallDto | null>(null)
  let cancelling = $state(false)
  let cancelError = $state<ShownError | null>(null)
  function askCancel(c: CallDto) {
    cancelError = null
    cancelOf = c
  }
  async function confirmCancel() {
    if (!cancelOf) return
    cancelling = true
    cancelError = null
    try {
      await meetings.cancel(cancelOf.id)
      cancelOf = null
      void invalidate(CALLS_DEPENDENCY)
    } catch (err) {
      cancelError = shownProblemOf(err)
    } finally {
      cancelling = false
    }
  }

  // ── Agenda of a booked meeting, set ahead of time ───────────────────────
  /** A booked meeting nobody started yet: its agenda is set here (calls.agenda_set); once it runs, in the call. */
  const bookedAhead = (c: CallDto) => c.state === 'scheduled' && c.scheduledEnd !== null
  let agendaOf = $state<CallDto | null>(null)
  /** /calls?agenda=<id> (Calendar's event dialog links here) names a meeting that is not booked ahead anymore. */
  let agendaLinkError = $state<string | null>(null)
  function openAgendaFromLink() {
    const id = new URLSearchParams(window.location.search).get('agenda')
    if (!id) return
    const c = data.calls.find((x) => x.id === id)
    if (c && bookedAhead(c)) agendaOf = c
    else agendaLinkError = m.calls_list_agenda_gone()
  }
  const agendaLabel = (c: CallDto) =>
    c.agenda.length ? m.calls_list_agenda_count({ count: c.agenda.length }) : m.calls_list_agenda()

  const whenFmt = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
</script>

<svelte:head><title>{docTitle(m.calls_list_title())}</title></svelte:head>

{#snippet contextIcon(c: CallDto)}
  {#if c.contextKind === 'channel'}<Hash
      class="size-3"
      aria-hidden="true"
    />{:else if c.contextKind === 'meeting'}<Users class="size-3" aria-hidden="true" />{/if}
{/snippet}

<PageFrame testid="calls">
  <PageHeader title={m.calls_list_title()} part="calls">
    {#snippet actions()}
      <div class="flex items-start gap-2">
        <CallNowButton schedule={scheduleCall} />
        <Button onclick={openNew} data-testid="calls-new-call">
          <Video class="size-4" aria-hidden="true" /> {m.calls_list_new_call()}
        </Button>
      </div>
    {/snippet}
  </PageHeader>

  {#if agendaLinkError}
    <p
      class="mt-6 max-w-2xl rounded-lg border border-border bg-foreground/[0.03] px-4 py-3 text-sm"
      role="status"
      data-testid="calls-agenda-gone"
    >
      {agendaLinkError}
    </p>
  {/if}

  {#if data.notConfigured}
    <p
      class="mt-6 max-w-2xl rounded-lg border border-border bg-foreground/[0.03] px-4 py-3 text-sm"
      role="status"
      data-testid="calls-not-configured"
    >
      {m.calls_list_not_configured({ reason: data.notConfigured })}
    </p>
  {/if}

  {#if live.length > 0}
    <section class="mt-8 max-w-2xl" aria-labelledby="calls-live">
      <Heading level={2} id="calls-live" class="text-muted-foreground">{m.calls_list_live_now()}</Heading>
      {#if joinError}<ErrorNotice
          class="mt-2"
          testid="calls-join-error"
          error={joinError.error}
          agent={joinError.agent}
          attempted="Joining a live call from /calls"
        />{/if}
      <ul class="mt-2 flex flex-col gap-2" data-testid="calls-live">
        {#each live as c (c.id)}
          <li
            class="flex items-center gap-3 rounded-lg border border-emerald-600/30 bg-emerald-600/5 px-4 py-3"
            data-testid="calls-live-item"
            data-id={c.id}
          >
            <span
              class="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"
            >
              <Video class="size-4" aria-hidden="true" />
            </span>
            <div class="min-w-0 flex-1">
              <p class="flex items-center gap-1 truncate text-sm font-semibold">
                {@render contextIcon(c)}<span class="truncate">{c.title}</span>
              </p>
              <p class="truncate text-xs text-muted-foreground">
                {c.externalUrl
                  ? m.calls_list_on_another_service()
                  : c.state === 'ringing'
                    ? m.calls_list_ringing({ name: c.startedByName })
                    : c.state === 'scheduled'
                      ? c.scheduledEnd
                        ? m.calls_list_open_until({ time: timeFmt.format(new Date(c.scheduledEnd)) })
                        : m.calls_list_open_to_join()
                      : m.calls_list_in_progress({ count: inRoom(c) })}
              </p>
            </div>
            {#if bookedAhead(c)}
              <Button
                variant="outline"
                onclick={() => (agendaOf = c)}
                data-testid="calls-agenda"
                ><ListChecks aria-hidden="true" /> {agendaLabel(c)}</Button
              >
            {/if}
            {#if hosting(c)}
              <Button
                variant="outline"
                onclick={() => (guestsOf = c)}
                data-testid="calls-guests"
                >{c.guests.length
                  ? m.calls_list_guests_count({ count: c.guests.length })
                  : m.calls_list_guests()}</Button
              >
            {/if}
{#if cancellable(c)}
              <Button
                variant="ghost"
                onclick={() => askCancel(c)}
                data-testid="calls-cancel">{m.calls_list_cancel()}</Button
              >
            {/if}
            <Button
              variant="accent"
              onclick={() => joinCall(c)}
              data-testid="calls-join"
              >{#if c.externalUrl}<ExternalLink aria-hidden="true" /> {m.calls_list_open_link()}{:else}{c.participants.some(
                  (p) => p.userId === data.me && p.joinedAt !== null,
                )
                  ? m.calls_list_rejoin()
                  : m.calls_list_join()}{/if}</Button
            >
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if upcoming.length > 0}
    <section class="mt-8 max-w-2xl" aria-labelledby="calls-upcoming">
      <Heading level={2} id="calls-upcoming" class="text-muted-foreground">{m.calls_list_upcoming()}</Heading>
      <ul
        class="mt-2 divide-y divide-border rounded-lg border border-border"
        data-testid="calls-upcoming"
      >
        {#each upcoming as c (c.id)}
          <li
            class="flex items-center gap-3 px-4 py-3"
            data-testid="calls-upcoming-item"
            data-id={c.id}
          >
            <span
              class="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground"
            >
              <CalendarClock class="size-4" aria-hidden="true" />
            </span>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-semibold">{c.title}</p>
              <p class="truncate text-xs text-muted-foreground">
                <time datetime={c.scheduledStart}
                  >{whenFmt.format(new Date(c.scheduledStart!))}</time
                >
                {#if c.guests.length}{@const n = c.guests.filter((g) => !g.revoked).length}· {n === 1
                    ? m.calls_list_guest_one({ count: n })
                    : m.calls_list_guest_other({ count: n })}{/if}
                {#if c.externalUrl}· {m.calls_list_on_another_service_lower()}{/if}
              </p>
            </div>
            <Button
              variant="outline"
              onclick={() => (agendaOf = c)}
              data-testid="calls-agenda"
              ><ListChecks aria-hidden="true" /> {agendaLabel(c)}</Button
            >
            {#if hosting(c)}
              <Button
                variant="outline"
                onclick={() => (guestsOf = c)}
                data-testid="calls-guests">{m.calls_list_guests()}</Button
              >
            {/if}
            {#if cancellable(c)}
              <Button
                variant="ghost"
                onclick={() => askCancel(c)}
                data-testid="calls-cancel">{m.calls_list_cancel()}</Button
              >
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section class="mt-8 max-w-2xl" aria-labelledby="calls-recent">
    <Heading level={2} id="calls-recent" class="text-muted-foreground">{m.calls_list_recent()}</Heading>
    {#if recent.length === 0}
      <p class="mt-2 text-sm text-muted-foreground" data-testid="calls-empty">
        {m.calls_list_empty()}
      </p>
    {:else}
      <ul
        class="mt-2 divide-y divide-border rounded-lg border border-border"
        data-testid="calls-recent"
      >
        {#each recent as c (c.id)}
          {@const h = historyOf(c, data.me)}
          <li
            class="flex flex-wrap items-center gap-3 px-4 py-3"
            data-testid="calls-recent-item"
            data-id={c.id}
            data-outcome={c.state}
          >
            <span
              class={[
                'flex size-8 shrink-0 items-center justify-center rounded-full',
                h.tone === 'missed'
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-foreground/[0.06] text-muted-foreground',
              ]}
            >
              {#if h.tone === 'missed'}<PhoneMissed
                  class="size-4"
                  aria-label={m.calls_list_missed()}
                />{:else if h.direction === 'outgoing'}<PhoneOutgoing
                  class="size-4"
                  aria-label={m.calls_list_outgoing()}
                />{:else}<PhoneIncoming class="size-4" aria-label={m.calls_list_incoming()} />{/if}
            </span>
            <div class="min-w-0 flex-1">
              {#if c.contextKind === 'meeting'}
                <p class="flex items-center gap-1 truncate text-sm font-semibold">
                  {@render contextIcon(c)}<span class="truncate">{c.title}</span>
                </p>
              {:else}
                <!-- eslint-disable svelte/no-navigation-without-resolve -- resolve() plus a query string -->
                <a
                  href={conversationHref(c)}
                  class="flex items-center gap-1 truncate text-sm font-semibold hover:underline"
                  >{@render contextIcon(c)}<span class="truncate">{c.title}</span></a
                >
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
              {/if}
              <p class="truncate text-xs">
                <span
                  class={h.tone === 'missed'
                    ? 'font-medium text-destructive'
                    : 'text-muted-foreground'}
                  data-testid="calls-outcome">{h.outcome}</span
                >
                <span class="text-muted-foreground">
                  · <time datetime={c.startedAt} title={fullFmt.format(new Date(c.startedAt))}
                    >{when(c.startedAt)}</time
                  ></span
                >
              </p>
            </div>
            <span class="hidden shrink-0 -space-x-1 sm:flex" aria-hidden="true">
              {#each c.participants.filter((p) => p.userId !== data.me).slice(0, 3) as p (p.userId)}
                <UserAvatar name={p.name} size="sm" class="ring-2 ring-background" />
              {/each}
            </span>
            {#if data.transcripts[c.id]}
              <!-- eslint-disable svelte/no-navigation-without-resolve -- resolve('/calls') plus the call's id (a module page, not a core route id) -->
              <Badge
                href={`${resolve('/calls')}/${encodeURIComponent(c.id)}/transcript`}
                variant="secondary"
                class="shrink-0"
                data-testid="calls-transcript-link"
                ><FileText aria-hidden="true" />{m.calls_list_transcript()}</Badge
              >
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            {/if}
            {#if c.id in data.summaries}
              <div class="basis-full pl-11">
                <CallRowSummary
                  callId={c.id}
                  recap={data.summaries[c.id]}
                  kind={c.brain.turnedOnBy.includes(data.me) ? 'brain' : 'transcript'}
                  client={brainApi}
                />
              </div>
            {:else if (c.state === 'ended' || c.state === 'missed' || c.state === 'declined') && !data.transcripts[c.id] && c.participants.some((p) => p.userId === data.me && p.joinedAt !== null)}
              <p class="basis-full pl-11 text-xs text-muted-foreground" data-testid="calls-summary-none">
                {m.calls_list_no_transcript()}
              </p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</PageFrame>

<Dialog.Root bind:open={newOpen}>
  <Dialog.Content class="max-h-[90dvh] max-w-lg overflow-y-auto">
    <Dialog.Header>
      <Dialog.Title>{m.calls_list_new_call()}</Dialog.Title>
      <Dialog.Description>{m.calls_list_new_call_description()}</Dialog.Description>
    </Dialog.Header>
    {#key newKey}
      <NewCallForm
        people={others}
        ownCallsAvailable={data.notConfigured === null}
        onschedule={scheduleCall}
        ondone={() => (newOpen = false)}
        onjoin={(c) => {
          newOpen = false
          joinCall(c)
        }}
      />
    {/key}
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root open={guestsOf !== null} onOpenChange={(o) => !o && (guestsOf = null)}>
  <Dialog.Content class="max-h-[90dvh] max-w-lg overflow-y-auto">
    <Dialog.Header>
      <Dialog.Title>{m.calls_list_guests()}</Dialog.Title>
      <Dialog.Description>{guestsOf?.title}</Dialog.Description>
    </Dialog.Header>
    {#if guestsOf}
      {#key guestsOf.id}
        <MeetingGuests
          call={guestsOf}
          {client}
          onchange={(c) => {
            guestsOf = c
            void invalidate(CALLS_DEPENDENCY)
          }}
        />
      {/key}
    {/if}
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root open={agendaOf !== null} onOpenChange={(o) => !o && (agendaOf = null)}>
  <Dialog.Content class="max-h-[90dvh] max-w-lg overflow-y-auto">
    <Dialog.Header>
      <Dialog.Title>{m.calls_list_agenda()} · {agendaOf?.title}</Dialog.Title>
      <Dialog.Description>{m.calls_list_agenda_description()}</Dialog.Description>
    </Dialog.Header>
    {#if agendaOf}
      {#key agendaOf.id}
        <MeetingAgenda
          call={agendaOf}
          onsaved={() => {
            agendaOf = null
            void invalidate(CALLS_DEPENDENCY)
          }}
          oncancel={() => (agendaOf = null)}
        />
      {/key}
    {/if}
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root open={cancelOf !== null} onOpenChange={(o) => !o && !cancelling && (cancelOf = null)}>
  <Dialog.Content class="max-w-md">
    <Dialog.Header>
      <Dialog.Title>{m.calls_list_cancel_title()}</Dialog.Title>
      <Dialog.Description>{m.calls_list_cancel_body({ title: cancelOf?.title ?? '' })}</Dialog.Description>
    </Dialog.Header>
    {#if cancelError}<ErrorNotice
        testid="calls-cancel-error"
        error={cancelError.error}
        agent={cancelError.agent}
        attempted="Calling off a meeting from /calls"
      />{/if}
    <div class="flex justify-end gap-2">
      <Button variant="outline" disabled={cancelling} onclick={() => (cancelOf = null)}
        >{m.calls_list_cancel_keep()}</Button
      >
      <Button
        variant="destructive"
        disabled={cancelling}
        onclick={confirmCancel}
        data-testid="calls-cancel-confirm">{m.calls_list_cancel_confirm()}</Button
      >
    </div>
  </Dialog.Content>
</Dialog.Root>
