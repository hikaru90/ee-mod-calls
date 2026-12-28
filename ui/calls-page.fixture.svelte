<script lang="ts">
  // The Calls page under what the nucleus layout gives it (the live call feed), for component specs.
  import Page from '../routes/calls/+page.svelte'
  import { setLiveCalls, type LiveCalls } from 'eigen-sdk/official/ui/core/src/lib/calls/live-calls.svelte'

  let { data, feed }: { data: unknown; feed: LiveCalls } = $props()
  // svelte-ignore state_referenced_locally
  setLiveCalls(feed)
</script>

<Page data={data as never} params={{} as never} form={null as never} />
