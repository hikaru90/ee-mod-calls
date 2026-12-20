<script lang="ts">
  import type { ActiveCall, StartWith } from './active-call.svelte'
  import type { CallBrain } from './call-brain.svelte'
  import type { CallChat } from './call-chat.svelte'
  import type { CallTranscription } from './call-transcription.svelte'
  import Brain from '@lucide/svelte/icons/brain'
  import Captions from '@lucide/svelte/icons/captions'
  import CaptionsOff from '@lucide/svelte/icons/captions-off'
  import MessageSquare from '@lucide/svelte/icons/message-square'
  import Mic from '@lucide/svelte/icons/mic'
  import MicOff from '@lucide/svelte/icons/mic-off'
  import PhoneOff from '@lucide/svelte/icons/phone-off'
  import PictureInPicture2 from '@lucide/svelte/icons/picture-in-picture-2'
  import ScreenShare from '@lucide/svelte/icons/screen-share'
  import ScreenShareOff from '@lucide/svelte/icons/screen-share-off'
  import Settings2 from '@lucide/svelte/icons/settings-2'
  import UserPlus from '@lucide/svelte/icons/user-plus'
  import Users from '@lucide/svelte/icons/users'
  import Video from '@lucide/svelte/icons/video'
  import VideoOff from '@lucide/svelte/icons/video-off'
  import Volume2 from '@lucide/svelte/icons/volume-2'
  import X from '@lucide/svelte/icons/x'
  import { mount, onDestroy, onMount, unmount } from 'svelte'
  import type { AgendaClient, BrainClient, CallDto, CallPeopleClient, CallsClient } from '../published/client'
  import { shownProblemOf } from '../published/client'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import AddPeople from './add-people.svelte'
  import { callClock } from './format'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import { m } from './m'
  import BrainRecap from './brain-recap.svelte'
  import CallAgendaOverlay from './call-agenda-overlay.svelte'
  import CallBrainPanel from './call-brain-panel.svelte'
  import CallChatPanel from './call-chat-panel.svelte'
  import CallTile from './call-tile.svelte'
  import DevicePicker from './device-picker.svelte'
  import { gridLayout, stageOf } from './layout'
  import MiniCallWindow from './mini-call-window.svelte'
  import { browserMiniCallEnv, MiniCall, miniCallVideo } from './mini-call.svelte'
  import MeetingGuests from './meeting-guests.svelte'
  import TranscriptInfo from './transcript-info.svelte'

  /**
   * The call tab's view of the live call (plan/video-calls.md §3). The call
   * itself is the ActiveCall the call page owns: mounting this view opens it —
   * joins, or just shows it when I am in it already. Only the hang-up button,
   * closing the tab or the call ending ends it. In another call already → it
   * says so plainly and joins nothing.
   *
   * The stage uses the space: a shared screen big with people in a strip;
   * two people → the other fills the stage and I am a small self view;
   * otherwise a grid sized to the count and the stage's aspect, the active
   * speaker emphasised.
   *
   * The header shows how long the call has been going (from the server's
   * answer time: the same number for everyone, kept on a rejoin) and, with
   * `transcription`, that the call is transcribed and by whom; the controls
   * carry my own transcription switch.
   *
   * The Company Brain (modules/calls/brain.ts): everyone in the call — guests
   * too — sees "Company Brain listening" in the header while it is on. With
   * `brain` (people of the company) the controls open its panel: the switch,
   * "Ask the Brain", my private answers and what was shared. With
   * `brainRecap`, the ended screen offers whoever switched it on a recap.
   *
   * The chat (proposal bb05b451): with `chat`, the controls carry its toggle —
   * a badge counts lines from others while the panel is closed — and the panel
   * sits beside the stage (over it on a phone), one side panel at a time.
   * `chatDictation`: the chat line takes dictation (people of the company).
   *
   * The mini call (mini-call.svelte.ts): everyone in the call in a small
   * window on top — from the controls' "Mini window" button, or by itself
   * when I switch to another tab in the call. Leaving the call closes it.
   */
  let {
    active,
    call,
    me,
    leaveLabel,
    onleave,
    onhungup,
    onopen,
    startWith = { microphone: true, camera: true },
    transcription = null,
    transcriptHref = null,
    brain = null,
    brainRecap = null,
    recapImportHref = null,
    chat = null,
    chatDictation = true,
    invite = null,
    agenda = null,
    people = null,
  }: {
    active: ActiveCall
    call: CallDto
    me: string
    /** The leave button's words once the call is over or never started ("Close", "Back to calls"). */
    leaveLabel: string
    /** The leave button. */
    onleave: () => void
    /** After the hang-up button left the call. */
    onhungup: () => void
    /** Go to the call I am in (from "already in a call"). */
    onopen: (callId: string) => void
    /** Devices to turn on once connected (a guest's choice on the preview). */
    startWith?: StartWith
    /** Call transcripts for this view (the indicator and my switch); null: this view shows none. */
    transcription?: CallTranscription | null
    /** Where the call's transcript is read after the call (people of the company); null: no link. */
    transcriptHref?: string | null
    /** The Company Brain, my side (members); null: no panel (a guest only sees the indicator). */
    brain?: CallBrain | null
    /** The recap after the call, offered to whoever switched the Brain on; null: no offer. */
    brainRecap?: Pick<BrainClient, 'brainRecap'> | null
    /** Where "Import into the brain" drafts the recap into the assistant chat (recap-import.ts); null: no offer. */
    recapImportHref?: string | null
    /** The call's chat (members and guests); null: this view has none. */
    chat?: CallChat | null
    /** The chat line takes dictation (false for a guest: no account to transcribe for). */
    chatDictation?: boolean
    /**
     * "Invite people from outside": the host of a call of our own invites guests
     * by email from inside the live call (calls.invite_guests); null: not the host
     * of such a call, no button.
     */
    invite?: Pick<CallsClient, 'inviteGuests' | 'revokeGuest'> | null
    /**
     * The call's agenda (wish round 12-10): the overlay over the stage — the
     * running point's stopwatch, ticks, Next; a member edits it (agenda.set).
     * null: no overlay. Shown while I am in the call and it has an agenda, or
     * to a member who can add one.
     */
    agenda?: AgendaClient | null
    /**
     * Colleagues in the call (wishes 521aa770, 94e80c70): "Add people" rings members of the company
     * into it with one click; an admin mutes someone from their tile and switches the company's
     * noise suppression in the devices panel. null: none of these (a guest).
     */
    people?: { client: CallPeopleClient; members: { id: string; name: string; image: string | null }[] } | null
  } = $props()

  let brainOpen = $state(false)

  function toggleBrainPanel() {
    brainOpen = !brainOpen
    if (brainOpen) {
      chat?.hide()
      void brain?.load()
    }
  }

  function toggleChat() {
    if (!chat) return
    if (!chat.open) brainOpen = false
    chat.toggle()
  }

  const unread = $derived(chat ? chat.unread : 0)

  const GAP = 8
  let stageW = $state(0)
  let stageH = $state(0)
  /** open() ran (in the browser): until then the page only says it is connecting. */
  let opened = $state(false)
  let devicesOpen = $state(false)
  let inviteOpen = $state(false)
  let addOpen = $state(false)
  let muteError = $state<ShownError | null>(null)

  /** An admin's mute button on someone else's tile (calls.mute); null for my own tile and for others. */
  function muteOf(t: { identity: string; isLocal: boolean }): (() => void) | null {
    const client = people?.client
    if (!client || !active.moderator || t.isLocal) return null
    return () => {
      muteError = null
      client.mute(call.id, t.identity).catch((err: unknown) => (muteError = shownProblemOf(err)))
    }
  }

  const mine = $derived(active.call?.id === call.id)
  const busy = $derived(!mine && active.inCall)
  const s = $derived(active.state)
  const participants = $derived(active.participants)
  const stage = $derived(stageOf(participants, active.speaker))
  const others = $derived(participants.filter((p) => !p.isLocal))
  const grid = $derived(
    stage.mode === 'grid'
      ? gridLayout({ width: stageW, height: stageH, count: stage.tiles.length, gap: GAP })
      : null,
  )
  /** The focus strip sits at the side on a wide stage, under the shared screen on a narrow one. */
  const wide = $derived(stageW >= 640 && stageW > stageH * 1.2)
  const portrait = $derived(stageH > stageW)

  /** The clock's "now", ticking each second from mount (an interval, not an effect). */
  let nowMs = $state(Date.now())
  let tick: ReturnType<typeof setInterval> | undefined

  let stageEl = $state<HTMLElement | null>(null)
  /** The mini call: everyone in a small window on top (wish 12-16; everyone since 12-19). */
  const mini = new MiniCall({
    render: (target) => {
      const view = mount(MiniCallWindow, { target, props: { active, onhangup: hangUp } })
      return () => void unmount(view)
    },
    video: () => miniCallVideo(stageEl),
    title: () => active.call?.title ?? call.title,
    toggleMicrophone: () => void active.turn('microphone', !active.state.mic),
    toggleCamera: () => void active.turn('camera', !active.state.camera),
    hangUp: () => void hangUp(),
  })
  let unsubscribeMini = () => {}

  onMount(() => {
    mini.connect(browserMiniCallEnv())
    const syncMini = () =>
      mini.sync(active.call?.id === call.id && active.inCall, active.state.mic, active.state.camera)
    unsubscribeMini = active.subscribe(syncMini)
    active.open(call, me, startWith)
    opened = true
    syncMini()
    tick = setInterval(() => (nowMs = Date.now()), 1000)
  })

  onDestroy(() => {
    unsubscribeMini()
    mini.disconnect()
    clearInterval(tick)
    if (active.call?.id === call.id) active.release()
  })

  /** The call as the server last told us (the feed / refreshes update it): its answer time starts the clock. */
  const answeredAt = $derived(mine ? (active.call?.answeredAt ?? null) : null)
  const clock = $derived(
    answeredAt && (s.phase === 'connected' || s.phase === 'reconnecting')
      ? callClock(answeredAt, nowMs)
      : null,
  )
  const transcribed = $derived(
    transcription && mine && active.inCall ? transcription.transcribed : [],
  )
  /** The indicator everyone in the call sees (my own switch shows at once). */
  const brainListening = $derived(
    mine && active.inCall && (brain ? brain.listening : active.call?.brain.listening === true),
  )
  const brainBy = $derived(mine ? (active.call?.brain.byName ?? null) : null)
  /** I am out of the call and switched the Brain on in it: offer the recap (the server says so if the call still goes on). */
  const recapOffered = $derived(
    brainRecap !== null &&
      mine &&
      (s.ended === 'call_over' || s.ended === 'hung_up') &&
      (active.call?.brain.turnedOnBy.includes(me) ?? false),
  )

  async function hangUp() {
    await active.hangUp()
    onhungup()
  }

  function toggleDevices() {
    devicesOpen = !devicesOpen
    inviteOpen = false
    addOpen = false
    if (devicesOpen) void active.refreshDevices()
  }

  const status = $derived(
    !opened
      ? m.calls_view_connecting()
      : !mine
        ? ''
        : s.phase === 'connecting'
          ? m.calls_view_connecting()
          : s.phase === 'reconnecting'
            ? m.calls_view_reconnecting()
            : s.phase === 'connected'
              ? others.length === 0
                ? m.calls_view_waiting()
                : m.calls_view_in_call({ count: participants.length })
              : s.phase === 'ended'
                ? m.calls_view_status_ended()
                : m.calls_view_not_connected(),
  )

  const endedText = $derived.by(() => {
    switch (s.ended) {
      case 'hung_up':
        return m.calls_view_ended_hung_up()
      case 'joined_elsewhere':
        return m.calls_view_ended_elsewhere()
      case 'connection_lost':
        return m.calls_view_ended_lost()
      case 'call_over':
        return active.finalState === 'missed'
          ? m.calls_view_ended_missed()
          : active.finalState === 'declined'
            ? m.calls_view_ended_declined()
            : m.calls_view_ended_over()
      default:
        return ''
    }
  })
</script>

{#snippet control(
  label: string,
  pressed: boolean,
  testid: string,
  on: boolean,
  onclick: () => void,
)}
  <button
    type="button"
    class={[
      'grid size-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-50 sm:size-12',
      pressed
        ? 'bg-white text-neutral-900 hover:bg-white/90'
        : 'bg-white/15 text-white hover:bg-white/25',
    ]}
    aria-label={label}
    title={label}
    aria-pressed={pressed}
    disabled={s.phase !== 'connected'}
    data-testid={testid}
    data-on={on ? 'true' : 'false'}
    {onclick}
  >
    {#if testid === 'call-mic'}{#if on}<Mic class="size-5" />{:else}<MicOff class="size-5" />{/if}
    {:else if testid === 'call-camera'}{#if on}<Video class="size-5" />{:else}<VideoOff
          class="size-5"
        />{/if}
    {:else if on}<ScreenShareOff class="size-5" />{:else}<ScreenShare class="size-5" />{/if}
  </button>
{/snippet}

<div
  class="flex h-full min-h-0 w-full flex-1 flex-col bg-neutral-950 text-neutral-50"
  data-testid="call-view"
  data-phase={mine ? s.phase : 'none'}
  data-mode={mine ? stage.mode : 'none'}
>
  <header class="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-4 sm:px-5">
    <div class="min-w-0 flex-1">
      <h1 class="truncate text-base font-semibold" data-testid="call-title">{call.title}</h1>
      <p class="truncate text-xs text-neutral-400" data-testid="call-status">{status}</p>
    </div>
    {#if transcribed.length > 0}
      <span
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium"
        role="status"
        title={m.calls_view_transcribed_title({ names: transcribed.join(', ') })}
        data-testid="call-transcript-indicator"
        ><span class="size-1.5 rounded-full bg-red-500" aria-hidden="true"></span>{m.calls_view_transcript_on()}</span
      >
    {/if}
    {#if transcription && mine && active.inCall && !transcription.unavailable}
      {#if transcription.callOff}
        <span
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium"
          role="status"
          data-testid="call-transcript-off"
          >{m.calls_view_transcript_off_by({
            name:
              transcription.callOff.by === me ? m.calls_view_you() : transcription.callOff.byName,
          })}</span
        >
        <button
          type="button"
          class="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium hover:bg-white/25 disabled:opacity-50"
          title={m.calls_view_turn_on_title()}
          disabled={s.phase !== 'connected'}
          data-testid="call-transcript-call-toggle"
          onclick={() => transcription?.toggleCall()}>{m.calls_view_turn_on()}</button
        >
      {:else}
        <button
          type="button"
          class="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium hover:bg-white/20 disabled:opacity-50"
          title={m.calls_view_stop_all_title()}
          disabled={s.phase !== 'connected'}
          data-testid="call-transcript-call-toggle"
          onclick={() => transcription?.toggleCall()}>{m.calls_view_transcript_off_all()}</button
        >
      {/if}
    {/if}
    {#if brainListening}
      <span
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium"
        role="status"
        title={brainBy
          ? m.calls_view_brain_by_title({ name: brainBy })
          : m.calls_view_brain_title()}
        data-testid="call-brain-indicator"
        ><span class="size-1.5 rounded-full bg-amber-300" aria-hidden="true"></span>{m.calls_view_brain_listening()}</span
      >
    {/if}
    {#if clock}
      <span
        class="shrink-0 font-mono text-sm tabular-nums text-neutral-300"
        aria-label={m.calls_view_clock_label({ clock })}
        data-testid="call-clock">{clock}</span
      >
    {/if}
    {#if transcription}
      <div class="shrink-0 text-neutral-300 [&_button]:text-neutral-300 [&_button:hover]:bg-white/10 [&_button:hover]:text-white">
        <TranscriptInfo />
      </div>
    {/if}
  </header>

  {#if !opened}
    <div
      class="grid flex-1 place-items-center text-sm text-neutral-400"
      data-testid="call-connecting"
    >
      {m.calls_view_connecting()}
    </div>
  {:else if !mine}
    <div class="grid flex-1 place-items-center p-6 text-center" data-testid="call-busy">
      <div class="max-w-sm">
        {#if busy && active.call}
          <p class="text-base font-semibold" role="alert">
            {m.calls_view_busy({ title: active.call.title })}
          </p>
          <p class="mt-2 text-sm text-neutral-400">{m.calls_view_busy_hint()}</p>
          <div class="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              class="h-9 rounded-md bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-white/90"
              data-testid="call-busy-back"
              onclick={() => active.call && onopen(active.call.id)}>{m.calls_view_back_to_call()}</button
            >
            <button
              type="button"
              class="h-9 rounded-md border border-white/20 px-4 text-sm font-semibold hover:bg-white/10"
              data-testid="call-back"
              onclick={onleave}>{leaveLabel}</button
            >
          </div>
        {:else}
          <p class="text-base font-semibold">{m.calls_view_other_over()}</p>
          <div class="mt-5 flex justify-center gap-2">
            <button
              type="button"
              class="h-9 rounded-md bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-white/90"
              data-testid="call-join"
              onclick={() => active.open(call, me, startWith)}>{m.calls_view_join()}</button
            >
          </div>
        {/if}
      </div>
    </div>
  {:else if s.phase === 'error' && s.problem}
    <div
      class="grid flex-1 place-items-center p-6 text-center"
      data-testid="call-problem"
      data-kind={s.problem.kind}
    >
      <div class="max-w-sm">
        <ErrorNotice
          class="items-center text-base font-semibold"
          error={s.problem.message}
          agent={s.problem.agent}
          attempted="Joining a video call"
        />
        {#if s.problem.kind === 'not_configured'}
          <p class="mt-2 text-sm text-neutral-400">
            {m.calls_view_not_configured()}
          </p>
        {/if}
        <div class="mt-5 flex justify-center gap-2">
          {#if s.problem.kind === 'failed'}
            <button
              type="button"
              class="h-9 rounded-md bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-white/90"
              data-testid="call-retry"
              onclick={() => active.rejoin()}>{m.calls_view_try_again()}</button
            >
          {/if}
          <button
            type="button"
            class="h-9 rounded-md border border-white/20 px-4 text-sm font-semibold hover:bg-white/10"
            data-testid="call-back"
            onclick={onleave}>{leaveLabel}</button
          >
        </div>
      </div>
    </div>
  {:else if s.phase === 'ended'}
    <div
      class="grid flex-1 place-items-center p-6 text-center"
      data-testid="call-ended"
      data-reason={s.ended}
    >
      <div class="max-w-sm">
        <p class="text-base font-semibold">{endedText}</p>
        {#if recapOffered && brainRecap && active.call}
          <div class="mt-5">
            <BrainRecap
              callId={active.call.id}
              client={brainRecap}
              tone="dark"
              importHref={recapImportHref}
            />
          </div>
        {/if}
        <div class="mt-5 flex flex-wrap justify-center gap-2">
          {#if transcriptHref && (s.ended === 'hung_up' || s.ended === 'call_over')}
            <!-- eslint-disable svelte/no-navigation-without-resolve -- the page passes it through resolve() -->
            <a
              href={transcriptHref}
              class="inline-flex h-9 items-center rounded-md border border-white/20 px-4 text-sm font-semibold hover:bg-white/10"
              data-testid="call-transcript-link">{m.calls_view_transcript()}</a
            >
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
          {/if}
          {#if s.ended === 'connection_lost' || s.ended === 'joined_elsewhere'}
            <button
              type="button"
              class="h-9 rounded-md bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-white/90"
              data-testid="call-rejoin"
              onclick={() => active.rejoin()}>{m.calls_view_rejoin()}</button
            >
          {/if}
          <button
            type="button"
            class="h-9 rounded-md border border-white/20 px-4 text-sm font-semibold hover:bg-white/10"
            data-testid="call-back"
            onclick={onleave}>{leaveLabel}</button
          >
        </div>
      </div>
    </div>
  {:else}
    <div class="relative flex min-h-0 flex-1">
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col p-2 sm:p-3">
        {#if s.notices.length > 0 || active.audioBlocked || transcription?.problem || mini.problem}
          <div
            class="absolute inset-x-2 top-2 z-10 mx-auto flex max-w-2xl flex-col gap-2 sm:inset-x-3 sm:top-3"
          >
            {#each s.notices as n (n.device)}
              <div
                class="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-neutral-900/95 p-3 text-sm"
                role="alert"
                data-testid="call-notice"
                data-device={n.device}
                data-failure={n.failure}
              >
                <p class="min-w-0 flex-1">{n.message}</p>
                <button
                  type="button"
                  class="text-neutral-400 hover:text-white"
                  aria-label={m.calls_view_dismiss()}
                  onclick={() => active.dismissNotice(n.device)}><X class="size-4" /></button
                >
              </div>
            {/each}
            {#if mini.problem}
              <div
                class="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-neutral-900/95 p-3 text-sm"
                role="alert"
                data-testid="call-mini-problem"
              >
                <p class="min-w-0 flex-1">{mini.problem}</p>
                <button
                  type="button"
                  class="text-neutral-400 hover:text-white"
                  aria-label={m.calls_view_dismiss()}
                  onclick={() => mini.dismissProblem()}><X class="size-4" /></button
                >
              </div>
            {/if}
            {#if transcription?.problem}
              <div
                class="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-neutral-900/95 p-3 text-sm"
                data-testid="call-transcript-problem"
              >
                <ErrorNotice
                  class="min-w-0 flex-1"
                  error={transcription.problem.error}
                  agent={transcription.problem.agent}
                  attempted="Transcribing my microphone in a call"
                />
                {#if transcription.unsent > 0}
                  <button
                    type="button"
                    class="shrink-0 rounded-md bg-white/15 px-2 py-1 text-xs font-medium hover:bg-white/25"
                    data-testid="call-transcript-retry"
                    onclick={() => transcription?.retry()}>{m.calls_view_retry()}</button
                  >
                {/if}
                {#if !transcription.unavailable}
                  <button
                    type="button"
                    class="text-neutral-400 hover:text-white"
                    aria-label={m.calls_view_dismiss()}
                    onclick={() => transcription?.dismissProblem()}><X class="size-4" /></button
                  >
                {/if}
              </div>
            {/if}
            {#if active.audioBlocked}
              <button
                type="button"
                class="flex items-center justify-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-neutral-900 hover:bg-white/90"
                data-testid="call-start-audio"
                onclick={() => active.startAudio()}
                ><Volume2 class="size-4" aria-hidden="true" /> {m.calls_view_start_audio()}</button
              >
            {/if}
          </div>
        {/if}

        <div
          class="relative min-h-0 flex-1"
          bind:clientWidth={stageW}
          bind:clientHeight={stageH}
          bind:this={stageEl}
          data-testid="call-stage"
        >
          {#if s.phase === 'connecting'}
            <div
              class="grid h-full place-items-center text-sm text-neutral-400"
              data-testid="call-connecting"
            >
              {m.calls_view_connecting()}
            </div>
          {:else if stage.mode === 'grid' && grid}
            <div
              class="flex size-full flex-wrap content-center items-center justify-center"
              style="gap:{GAP}px"
              data-testid="call-grid"
              data-columns={grid.columns}
            >
              {#each stage.tiles as t (t.key)}
                <CallTile
                  tile={t}
                  onmute={muteOf(t)}
                  emphasised={stage.tiles.length > 2 && t.identity === stage.speaker}
                  style="width:{grid.tileWidth}px;height:{grid.tileHeight}px"
                />
              {/each}
            </div>
          {:else if stage.mode === 'pair'}
            <div class="relative size-full" data-testid="call-grid">
              <CallTile tile={stage.main} onmute={muteOf(stage.main)} fit={portrait ? 'cover' : 'contain'} class="size-full" />
              <!-- The self view floats over the other person's corner. -->
              <div
                class="absolute right-2 bottom-2 z-[1] aspect-[3/4] w-24 sm:right-3 sm:bottom-3 sm:aspect-video sm:w-56"
              >
                <CallTile tile={stage.self} size="small" class="size-full shadow-lg" />
              </div>
            </div>
          {:else if stage.mode === 'focus'}
            <div
              class={['flex size-full', wide ? 'flex-row' : 'flex-col']}
              style="gap:{GAP}px"
              data-testid="call-grid"
            >
              <div class="min-h-0 min-w-0 flex-1">
                <CallTile tile={stage.main} onmute={muteOf(stage.main)} fit="contain" class="size-full" />
              </div>
              <div
                class={[
                  'flex shrink-0',
                  wide ? 'w-52 flex-col overflow-y-auto' : 'h-24 flex-row overflow-x-auto',
                ]}
                style="gap:{GAP}px"
                data-testid="call-strip"
              >
                {#each stage.strip as t (t.key)}
                  <CallTile
                    tile={t}
                  onmute={muteOf(t)}
                    size="small"
                    emphasised={t.identity === stage.speaker && t.kind === 'camera'}
                    class={['shrink-0', wide ? 'aspect-video w-full' : 'h-full aspect-video'].join(
                      ' ',
                    )}
                  />
                {/each}
              </div>
            </div>
          {/if}
        </div>
        {#if agenda && mine && active.inCall && active.call && (active.call.agenda.length > 0 || agenda.set)}
          <div class="pointer-events-none absolute bottom-3 left-3 z-10 sm:bottom-4 sm:left-4">
            <CallAgendaOverlay call={active.call} client={agenda} onchange={(c) => active.update(c)} />
          </div>
        {/if}
      </div>
      {#if brain && brainOpen && active.inCall}
        <!-- Beside the stage on a wide screen; over it on a phone. -->
        <div
          class="absolute inset-0 z-20 sm:static sm:z-auto sm:w-80 sm:shrink-0 sm:border-l sm:border-white/10"
        >
          <CallBrainPanel {brain} onclose={() => (brainOpen = false)} />
        </div>
      {:else if chat && chat.open && active.inCall}
        <div
          class="absolute inset-0 z-20 sm:static sm:z-auto sm:w-80 sm:shrink-0 sm:border-l sm:border-white/10"
        >
          <CallChatPanel {chat} dictation={chatDictation} onclose={() => chat?.hide()} />
        </div>
      {/if}
    </div>
  {/if}

  {#if mine && active.inCall}
    <div class="relative shrink-0">
      {#if inviteOpen && invite}
        <div
          class="absolute inset-x-2 bottom-full z-20 mb-2 sm:inset-x-auto sm:right-1/2 sm:w-96 sm:translate-x-1/2"
          data-testid="call-invite-panel"
        >
          <div
            class="w-full rounded-xl border border-white/10 bg-neutral-900 p-3 text-sm text-neutral-50 shadow-xl"
          >
            <div class="mb-2 flex items-center justify-between">
              <p class="text-xs font-semibold tracking-wide text-neutral-400 uppercase">
                {m.calls_view_invite()}
              </p>
              <button
                type="button"
                class="grid size-7 place-items-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white"
                aria-label={m.calls_view_close_invite()}
                onclick={() => (inviteOpen = false)}><X class="size-4" /></button
              >
            </div>
            <MeetingGuests
              call={active.call ?? call}
              client={invite}
              onchange={(c) => active.update(c)}
            />
          </div>
        </div>
      {:else if addOpen && people}
        <div
          class="absolute inset-x-2 bottom-full z-20 mb-2 sm:inset-x-auto sm:right-1/2 sm:w-80 sm:translate-x-1/2"
        >
          <AddPeople
            call={active.call ?? call}
            {me}
            members={people.members}
            client={people.client}
            onchange={(c) => active.update(c)}
            onclose={() => (addOpen = false)}
          />
        </div>
      {:else if devicesOpen}
        <div
          class="absolute inset-x-2 bottom-full z-20 mb-2 sm:inset-x-auto sm:right-1/2 sm:w-80 sm:translate-x-1/2"
        >
          <DevicePicker {active} people={people?.client ?? null} onclose={() => (devicesOpen = false)} />
        </div>
      {:else if muteError}
        <div
          class="absolute inset-x-2 bottom-full z-20 mb-2 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-neutral-900 p-3 text-sm text-neutral-50 shadow-xl sm:inset-x-auto sm:right-1/2 sm:w-96 sm:translate-x-1/2"
          data-testid="call-mute-error"
        >
          <ErrorNotice class="min-w-0 flex-1" error={muteError.error} agent={muteError.agent} attempted="Muting someone in a call" />
          <button
            type="button"
            class="text-neutral-400 hover:text-white"
            aria-label={m.calls_view_dismiss()}
            onclick={() => (muteError = null)}><X class="size-4" /></button
          >
        </div>
      {/if}
      <footer
        class="flex flex-wrap items-center justify-center gap-1.5 border-t border-white/10 px-2 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-3"
        data-testid="call-controls"
      >
        <span class="relative inline-flex">
          {#if active.mutedButSpeaking && !s.mic}
            <button
              type="button"
              class="absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-900 shadow-lg hover:bg-white/90"
              role="status"
              data-testid="call-muted-hint"
              onclick={() => active.unmuteFromHint()}
              ><MicOff class="mr-1 inline size-3.5" aria-hidden="true" />{m.calls_view_muted_hint()}</button
            >
          {/if}
          {@render control(
            s.mic ? m.calls_view_mute() : m.calls_view_unmute(),
            !s.mic,
            'call-mic',
            s.mic,
            () => active.turn('microphone', !s.mic),
          )}
        </span>
        {@render control(
          s.camera ? m.calls_view_camera_off() : m.calls_view_camera_on(),
          !s.camera,
          'call-camera',
          s.camera,
          () => active.turn('camera', !s.camera),
        )}
        {#if active.canShareScreen}
          {@render control(
            s.screen ? m.calls_view_stop_sharing() : m.calls_view_share_screen(),
            s.screen,
            'call-screen',
            s.screen,
            () => active.turn('screen', !s.screen),
          )}
        {/if}
        {#if transcription && !transcription.unavailable}
          <button
            type="button"
            class={[
              'grid size-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-50 sm:size-12',
              transcription.on
                ? 'bg-white/15 text-white hover:bg-white/25'
                : 'bg-white text-neutral-900 hover:bg-white/90',
            ]}
            aria-label={transcription.on
              ? m.calls_view_transcribe_stop()
              : m.calls_view_transcribe_start()}
            title={transcription.on
              ? m.calls_view_transcribe_on_title()
              : m.calls_view_transcribe_off_title()}
            aria-pressed={transcription.on}
            disabled={s.phase !== 'connected'}
            data-testid="call-transcribe"
            onclick={() => transcription?.toggle()}
            >{#if transcription.on}<Captions class="size-5" />{:else}<CaptionsOff
                class="size-5"
              />{/if}</button
          >
        {/if}
        {#if brain}
          <button
            type="button"
            class={[
              'relative grid size-11 shrink-0 place-items-center rounded-full transition-colors sm:size-12',
              brainOpen
                ? 'bg-white text-neutral-900 hover:bg-white/90'
                : 'bg-white/15 text-white hover:bg-white/25',
            ]}
            aria-label={m.calls_view_brain()}
            title={brain.listening
              ? m.calls_view_brain_on_title()
              : m.calls_view_brain_off_title()}
            aria-expanded={brainOpen}
            data-testid="call-brain-button"
            onclick={toggleBrainPanel}
            ><Brain class="size-5" />{#if brain.listening}<span
                class="absolute top-2 right-2 size-2 rounded-full bg-amber-300"
                aria-hidden="true"
              ></span>{/if}</button
          >
        {/if}
        {#if chat}
          <button
            type="button"
            class={[
              'relative grid size-11 shrink-0 place-items-center rounded-full transition-colors sm:size-12',
              chat.open
                ? 'bg-white text-neutral-900 hover:bg-white/90'
                : 'bg-white/15 text-white hover:bg-white/25',
            ]}
            aria-label={unread > 0 ? m.calls_view_chat_unread({ count: unread }) : m.calls_view_chat()}
            title={unread > 0 ? m.calls_view_chat_new_title({ count: unread }) : m.calls_view_chat_title()}
            aria-expanded={chat.open}
            data-testid="call-chat-button"
            onclick={toggleChat}
            ><MessageSquare class="size-5" />{#if unread > 0}<span
                class="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-xs leading-none font-semibold text-white tabular-nums"
                aria-hidden="true"
                data-testid="call-chat-unread">{unread > 99 ? '99+' : unread}</span
              >{/if}</button
          >
        {/if}
        {#if people && !(active.call ?? call).externalUrl}
          <button
            type="button"
            class={[
              'grid size-11 shrink-0 place-items-center rounded-full transition-colors sm:size-12',
              addOpen
                ? 'bg-white text-neutral-900 hover:bg-white/90'
                : 'bg-white/15 text-white hover:bg-white/25',
            ]}
            aria-label={m.calls_view_add_people()}
            title={m.calls_view_add_people_title()}
            aria-expanded={addOpen}
            data-testid="call-add-people-toggle"
            onclick={() => ((addOpen = !addOpen), (devicesOpen = false), (inviteOpen = false))}
            ><Users class="size-5" /></button
          >
        {/if}
        {#if invite}
          <button
            type="button"
            class={[
              'grid size-11 shrink-0 place-items-center rounded-full transition-colors sm:size-12',
              inviteOpen
                ? 'bg-white text-neutral-900 hover:bg-white/90'
                : 'bg-white/15 text-white hover:bg-white/25',
            ]}
            aria-label={m.calls_view_invite()}
            title={m.calls_view_invite_title()}
            aria-expanded={inviteOpen}
            data-testid="call-invite-toggle"
            onclick={() => ((inviteOpen = !inviteOpen), (devicesOpen = false), (addOpen = false))}
            ><UserPlus class="size-5" /></button
          >
        {/if}
        {#if mini.supported}
          <button
            type="button"
            class={[
              'grid size-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-50 sm:size-12',
              mini.open
                ? 'bg-white text-neutral-900 hover:bg-white/90'
                : 'bg-white/15 text-white hover:bg-white/25',
            ]}
            aria-label={mini.open ? m.calls_view_mini_close() : m.calls_view_mini_open()}
            title={mini.open ? m.calls_view_mini_close() : m.calls_view_mini_title()}
            aria-pressed={mini.open}
            disabled={s.phase !== 'connected'}
            data-testid="call-mini-toggle"
            onclick={() => mini.toggle()}><PictureInPicture2 class="size-5" /></button
          >
        {/if}
        <button
          type="button"
          class={[
            'grid size-11 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-50 sm:size-12',
            devicesOpen
              ? 'bg-white text-neutral-900 hover:bg-white/90'
              : 'bg-white/15 text-white hover:bg-white/25',
          ]}
          aria-label={m.calls_view_devices()}
          title={m.calls_view_devices_title()}
          aria-expanded={devicesOpen}
          disabled={s.phase !== 'connected'}
          data-testid="call-devices-toggle"
          onclick={toggleDevices}><Settings2 class="size-5" /></button
        >
        <button
          type="button"
          class="grid h-11 w-14 shrink-0 place-items-center rounded-full bg-red-600 text-white hover:bg-red-700 sm:h-12 sm:w-16"
          aria-label={m.calls_view_hang_up()}
          title={m.calls_view_hang_up()}
          data-testid="call-hangup"
          onclick={hangUp}><PhoneOff class="size-5" /></button
        >
      </footer>
    </div>
  {/if}
</div>
