<script lang="ts">
  import type { load } from './+page.server'
  import X from '@lucide/svelte/icons/x'
  import { onDestroy, onMount } from 'svelte'
  import { afterNavigate, beforeNavigate, goto } from 'eigen-sdk/official/ui'
  import { resolve } from 'eigen-sdk/official/ui'
  // The core shell's data (the Assistant switch) is page.data in an island; `data` is the module's own.
  import { page } from 'eigen-sdk/official/ui'
  import { browserPresenceChannel, CallPresence } from 'eigen-sdk/official/ui'
  import { callTabName, leaveDecision, openCallTab } from '../../../published/call-tab'
  import { agendaClient, brainClient, callPeopleClient, callsClient, chatClient, shownProblemOf } from '../../../published/client'
  import { getLiveCalls } from 'eigen-sdk/official/ui'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import { TRANSCRIPT_CHUNK_MS } from '../../../transcript'
  import { browserActiveCall } from '../../../ui/active-call.svelte'
  import { CallBrain } from '../../../ui/call-brain.svelte'
  import { CallChat } from '../../../ui/call-chat.svelte'
  import { browserCallTranscription } from '../../../ui/call-transcription.svelte'
  import CallView from '../../../ui/call-view.svelte'
  import { canInviteGuests } from '../../../ui/invite-guests'
  import { recapImportHref } from '../../../ui/recap-import'

  /**
   * The call page is a call's own tab (call-tab.ts; owner, 2026-11-16: "a
   * call always opens in a separate tab, so the main instance is kept clean").
   * Full-screen, no app shell (page data `callTab`). This page owns the live
   * call (ActiveCall) and tells the other tabs about it (CallPresence).
   *
   * While I am in the call nothing navigates this tab away: an in-app
   * navigation is cancelled with "hang up first", and a reload / close asks
   * the browser's own "leave this page?" first. Hanging up closes the tab when
   * the app opened it; otherwise (an address typed in) the ended state stays
   * with a way back to /calls. A call that ended on its own (declined, missed,
   * over) says so and offers Close — the tab does not vanish under the person.
   *
   * The call feed (the nucleus layout's) keeps the call's view current — its
   * answer time (the clock) and who is transcribed. This page also owns the
   * transcription of my microphone (CallTranscription), connected on mount.
   *
   * The call's chat (CallChat): new lines come on the call feed (`call.chat`);
   * on every feed change for this call while I am in it — the feed's
   * (re)connect snapshot included — it reads on from its cursor, so a line
   * the stream missed still arrives.
   */
  let { data }: PageProps<typeof load> = $props()

  // Which call this browser is in, across its tabs: a BroadcastChannel (call-presence.svelte.ts), so this
  // island's own listener sees the same as the nucleus layout's; connected on mount, closed on destroy.
  const presence = new CallPresence()
  const liveCalls = getLiveCalls()
  const client = callsClient()
  const peopleClient = callPeopleClient()
  const active = browserActiveCall(client)
  // "Invite people from outside": always in a call of our own (wish 698d3cd3) — see canInviteGuests.
  const canInvite = $derived(canInviteGuests(active.call ?? data.call, data.me))
  // svelte-ignore state_referenced_locally
  const transcription = browserCallTranscription(active, data.me, client, TRANSCRIPT_CHUNK_MS)
  // The Company Brain (members only): off until someone in the call switches it on; it answers only when asked.
  const brainApi = brainClient()
  // svelte-ignore state_referenced_locally
  const brain = new CallBrain({ active, me: data.me, client: brainApi })
  // svelte-ignore state_referenced_locally
  const chat = new CallChat({ callId: data.call.id, me: data.me, client: chatClient() })

  /** The app opened this tab (window.open), so it may close it again. */
  let closable = $state(false)
  let notice = $state<string | null>(null)
  /** Opening the other call's tab failed (e.g. the browser blocked it). */
  let openError = $state<ShownError | null>(null)
  let untrack = () => {}
  let unfeed = () => {}
  let unchat = () => {}

  /** The feed's newest view of this call (it leaves the feed once over: the ended view needs nothing more). */
  function fromFeed() {
    const c = liveCalls.calls.find((x) => x.id === data.call.id)
    if (!c) return
    active.update(c)
    if (active.inCall) void chat.catchUp()
  }

  onMount(() => {
    presence.connect(browserPresenceChannel)
    closable = window.opener !== null
    untrack = presence.track(active)
    transcription.connect()
    unfeed = liveCalls.subscribe(fromFeed)
    unchat = liveCalls.onChat((callId, message) => chat.receive(callId, message))
  })

  // Named after its call on every arrival, so Join / Accept elsewhere finds this tab.
  afterNavigate(() => {
    window.name = callTabName(data.call.id)
  })

  onDestroy(() => {
    untrack()
    presence.close()
    unfeed()
    unchat()
    active.close()
    transcription.close()
    if (typeof window !== 'undefined' && window.name.startsWith(callTabName(''))) window.name = ''
  })

  beforeNavigate((nav) => {
    const decision = leaveDecision(active.inCall, nav.willUnload)
    if (decision === 'allow') return
    // On an unload, cancelling makes the browser ask "leave this page?" itself.
    nav.cancel()
    if (decision === 'block') notice = m.calls_page_hang_up_first()
  })

  function leave() {
    if (closable) window.close()
    else void goto(resolve('/calls'))
  }

  function hungUp() {
    if (closable) window.close()
  }

  function openOther(callId: string) {
    try {
      openCallTab(callId)
    } catch (err) {
      openError = shownProblemOf(err)
    }
  }
</script>

<svelte:head><title>{docTitle(data.call.title, m.calls_list_title())}</title></svelte:head>

<div class="relative flex h-dvh flex-col" data-testid="call-tab">
  {#if notice}
    <div
      class="absolute inset-x-2 top-16 z-30 mx-auto flex max-w-md items-start gap-2 rounded-lg border border-amber-400/30 bg-neutral-900/95 p-3 text-sm text-neutral-50 shadow-lg"
      role="alert"
      data-testid="call-tab-notice"
    >
      <p class="min-w-0 flex-1">{notice}</p>
      <button
        type="button"
        class="text-neutral-400 hover:text-white"
        aria-label={m.calls_page_dismiss()}
        onclick={() => (notice = null)}><X class="size-4" /></button
      >
    </div>
  {/if}
  {#if openError}
    <div
      class="absolute inset-x-2 top-16 z-30 mx-auto flex max-w-md items-start gap-2 rounded-lg border border-amber-400/30 bg-neutral-900/95 p-3 text-sm text-neutral-50 shadow-lg"
      data-testid="call-tab-open-error"
    >
      <ErrorNotice
        class="min-w-0 flex-1"
        error={openError.error}
        agent={openError.agent}
        attempted="Opening another call's tab from a call"
      />
      <button
        type="button"
        class="text-neutral-400 hover:text-white"
        aria-label={m.calls_page_dismiss()}
        onclick={() => (openError = null)}><X class="size-4" /></button
      >
    </div>
  {/if}
  {#key data.call.id}
    <CallView
      {active}
      call={data.call}
      me={data.me}
      leaveLabel={closable ? m.calls_page_close() : m.calls_page_back_to_calls()}
      onleave={leave}
      onhungup={hungUp}
      onopen={openOther}
      {transcription}
      {brain}
      {chat}
      invite={canInvite ? client : null}
      agenda={agendaClient()}
      people={{ client: peopleClient, members: data.people }}
      brainRecap={brainApi}
      recapImportHref={(page.data.shell as { assistant?: boolean } | undefined)?.assistant === true ? recapImportHref('/', data.call) : null}
      transcriptHref={`${resolve('/calls')}/${encodeURIComponent(data.call.id)}/transcript`}
    />
  {/key}
</div>
