<script lang="ts">
  import { InfoPopover } from 'eigen-sdk/official/ui'
  import { m } from './m'

  /**
   * What a call's transcription means, on demand (owner wish: "Info über
   * Transkription oben rechts bei call join als Popover"): an info button at
   * the top right of the guest's join screen and of the call view, opening a
   * popover. The kit's InfoPopover closes it on Escape / outside click and
   * returns focus to the button. Every sentence states what the code does:
   *
   * - transcribed by default: state.ts newCall/addGuests (`transcribe: true`);
   * - my own switch: the captions button in the call's control bar (call-view.svelte, call-transcribe);
   * - the transcript: only people of the company who joined the call (service.ts transcript());
   * - a summary, once someone writes one: every company member, a direct call's only its
   *   participants (service.ts recapReadable / callRecap);
   * - kept until someone who was in the call deletes it (service.ts deleteTranscript; no expiry).
   */
  let { testid = 'call-transcript-info' }: { testid?: string } = $props()
</script>

<InfoPopover label={m.calls_transcript_info_label()} {testid} align="end">
  <p><strong>{m.calls_transcript_info_what()}</strong></p>
  <p>{m.calls_transcript_info_off()}</p>
  <p>{m.calls_transcript_info_readers()}</p>
  <p>{m.calls_transcript_info_kept()}</p>
</InfoPopover>
