<script lang="ts">
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import Video from '@lucide/svelte/icons/video'
  import X from '@lucide/svelte/icons/x'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import { getCallPresence } from 'eigen-sdk/official/ui'
  import { openCallTab, reserveCallTab, type OpenWindow } from '../published/call-tab'
  import { shownProblemOf, type CallDto, type CallsClient } from '../published/client'
  import { m } from './m'

  /**
   * The call button in a DM or channel header (plan/video-calls.md §2):
   * "Call" starts a call that rings the conversation's members; when a call
   * is already live there it says "Join" and opens that call — always in the
   * call's own tab (call-tab.ts). Refusals (e.g. "Calls are not set up on this
   * server", a blocked tab) are shown under the button.
   * One call at a time: while I am in another call (in any tab of this
   * browser) it says so and starts nothing (no one is rung).
   */
  let {
    kind,
    contextId,
    live = null,
    client,
    open,
  }: {
    kind: 'dm' | 'channel'
    contextId: string
    /** The live call in this conversation, from the call feed. */
    live?: CallDto | null
    client: Pick<CallsClient, 'start'>
    /** window.open (a spec's fake in component specs). */
    open?: OpenWindow
  } = $props()

  const presence = getCallPresence()

  let busy = $state(false)
  let error = $state<ShownError | null>(null)

  async function onclick() {
    error = null
    const current = presence.current
    if (current && current.id !== live?.id) {
      error = {
        error: live
          ? m.calls_list_already_in_call_join({ title: current.title })
          : m.calls_button_already_in_call_start({ title: current.title }),
        agent: null,
      }
      return
    }
    // The tab opens in the click itself (popup blockers); a blocked tab rings no one.
    let tab: ReturnType<typeof reserveCallTab>
    try {
      if (live) return openCallTab(live.id, open)
      tab = reserveCallTab(open)
    } catch (err) {
      error = shownProblemOf(err)
      return
    }
    busy = true
    try {
      const call = await client.start({ contextKind: kind, contextId })
      tab.show(call.id)
    } catch (err) {
      tab.cancel()
      error = shownProblemOf(err)
    } finally {
      busy = false
    }
  }
</script>

<div class="relative shrink-0">
  <button
    type="button"
    class={[
      'flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold disabled:opacity-60',
      live
        ? 'border-emerald-600/40 bg-emerald-600 text-white hover:bg-emerald-700'
        : 'border-border text-foreground hover:bg-foreground/[0.04]',
    ]}
    aria-label={live
      ? m.calls_guest_join()
      : kind === 'dm'
        ? m.calls_button_start_video_call()
        : m.calls_button_start_channel_call()}
    title={live ? m.calls_guest_join() : m.calls_join_video_call()}
    disabled={busy}
    data-testid="messages-call"
    data-live={live ? 'true' : 'false'}
    {onclick}
  >
    {#if busy}<LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />{:else}<Video
        class="size-3.5"
        aria-hidden="true"
      />{/if}
    <span>{live ? m.calls_list_join() : m.calls_button_call()}</span>
  </button>
  {#if error}
    <div
      class="absolute top-full right-0 z-30 mt-1 flex w-64 items-start gap-2 rounded-lg border border-destructive/40 bg-popover p-2 text-xs shadow-lg"
    >
      <ErrorNotice
        class="min-w-0 flex-1 text-xs"
        testid="messages-call-error"
        error={error.error}
        agent={error.agent}
        attempted={live
          ? 'Joining the call in this conversation'
          : 'Starting a call from a conversation header'}
      />
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground"
        aria-label={m.calls_page_dismiss()}
        onclick={() => (error = null)}><X class="size-3.5" /></button
      >
    </div>
  {/if}
</div>
