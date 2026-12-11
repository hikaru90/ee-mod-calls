<script lang="ts">
  import type { CallButtonEmbedProps } from '../../published/embeds'
  import { getLiveCalls } from 'eigen-sdk/official/ui'
  import { callsClient } from '../../published/client'
  import CallButton from '../../ui/call-button.svelte'

  /**
   * The calls.call-button embed (published/embeds.ts; orchestrator decision 2026-12-11): the Call /
   * Join button of a DM or channel header, placed by Messages with the kit's
   * `<ModuleEmbed embed={…} props={{ kind, contextId }} />`, so Messages never imports Calls. The
   * embed renderer hands an embed `{ data, form }`; the placing page's `props` arrive as fields of
   * `data` once the island mounts (the server render has none, so it renders nothing until then).
   * The embed has no server load: `data` is only what the placing page passed. The live call it
   * shows comes from the core's call feed (client bridge `calls.live`, the layout's one feed, as
   * before); starting a call is Calls' own client.
   */
  let { data }: { data: Partial<CallButtonEmbedProps>; form?: unknown } = $props()

  const liveCalls = getLiveCalls()
  const client = callsClient()
</script>

{#if data.kind && data.contextId}
  <CallButton kind={data.kind} contextId={data.contextId} live={liveCalls.liveFor(data.kind, data.contextId)} {client} />
{/if}
