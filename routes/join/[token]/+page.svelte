<script lang="ts">
  import type { load } from './+page.server'
  import { guestAgendaClient, guestCallsClient, guestChatClient, type LiveCallClient } from '../../../published/client'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import { TRANSCRIPT_CHUNK_MS } from '../../../transcript'
  import { browserActiveCall, type ActiveCall } from '../../../ui/active-call.svelte'
  import { CallChat } from '../../../ui/call-chat.svelte'
  import { browserCallTranscription } from '../../../ui/call-transcription.svelte'
  import GuestJoin from '../../../ui/guest-join.svelte'

  /** A guest's call link (proposal 844bab56): the page is GuestJoin over the guest routes. */
  let { data }: PageProps<typeof load> = $props()

  /** One guest client per join: the call and the transcription of the guest's microphone share it. */
  let client: LiveCallClient | null = null
  const makeActive = (name: () => string) => browserActiveCall((client = guestCallsClient(data.token, name)))
  const makeTranscription = (active: ActiveCall, me: string) => {
    if (!client) throw new Error('calls: the guest call has no client yet')
    return browserCallTranscription(active, me, client, TRANSCRIPT_CHUNK_MS)
  }
  /** The call's chat as this guest (their link is the proof). */
  const makeChat = (me: string, callId: string) => new CallChat({ callId, me, client: guestChatClient(data.token) })
  const getMedia = (c: MediaStreamConstraints) => {
    if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new Error(m.calls_join_no_media()))
    return navigator.mediaDevices.getUserMedia(c)
  }
</script>

<svelte:head>
  <title>{docTitle(data.view?.status === 'ok' ? data.view.title : m.calls_join_video_call())}</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<GuestJoin view={data.view} call={data.call} {makeActive} {makeTranscription} {getMedia} {makeChat} agenda={guestAgendaClient(data.token)} />
