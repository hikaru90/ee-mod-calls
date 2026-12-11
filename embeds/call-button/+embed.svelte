<script lang="ts">
  import type { CallButtonEmbedProps } from '../../published/embeds'
  import { getLiveCalls } from 'eigen-sdk/official/ui'
  import { callsClient } from '../../published/client'
  import CallButton from '../../ui/call-button.svelte'

  /**
   * The calls.call-button embed (published/embeds.ts; orchestrator decision 2026-12-11): the Call /
   * Join button of a DM or channel header, placed by Messages with `{ kind, contextId }`, so Messages
   * never imports Calls. The live call it shows comes from the core's call feed (client bridge
   * `calls.live`, the layout's one feed, as before); starting a call is Calls' own client. Same
   * button, same look and behaviour as when Messages rendered it from the core.
   */
  let { kind, contextId }: CallButtonEmbedProps = $props()

  const liveCalls = getLiveCalls()
  const client = callsClient()
</script>

<CallButton {kind} {contextId} live={liveCalls.liveFor(kind, contextId)} {client} />
