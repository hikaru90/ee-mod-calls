<script lang="ts">
  import { AgendaField, Button, ErrorNotice, agendaInput, rowsOf, type AgendaRow, type ShownError } from 'eigen-sdk/official/ui'
  import { agendaClient, shownProblemOf, type CallDto } from '../published/client'
  import { m } from './m'

  /**
   * A booked meeting's agenda, set ahead of time from /calls (Upcoming, or open to join and
   * nobody in yet): the same editor as New call and the in-call overlay, saved whole through
   * calls.agenda_set (PUT /api/calls/[id]/agenda). A point that already ran keeps its time and tick.
   */
  let {
    call,
    onsaved,
    oncancel,
  }: {
    call: CallDto
    /** The meeting as it is after the save. */
    onsaved: (call: CallDto) => void
    oncancel: () => void
  } = $props()

  const client = agendaClient()
  // The editor starts from the saved agenda (the dialog is keyed per call, so this runs per opening).
  // svelte-ignore state_referenced_locally
  let rows = $state<AgendaRow[]>(rowsOf(call.agenda))
  let busy = $state(false)
  let error = $state<ShownError | null>(null)

  async function save(event: SubmitEvent) {
    event.preventDefault()
    const set = client.set
    if (!set) return
    busy = true
    error = null
    try {
      onsaved(await set(call.id, agendaInput(rows)))
    } catch (err) {
      error = shownProblemOf(err)
    } finally {
      busy = false
    }
  }
</script>

<form class="flex flex-col gap-4" onsubmit={save} data-testid="meeting-agenda">
  <AgendaField bind:rows />
  {#if error}<ErrorNotice
      testid="meeting-agenda-error"
      error={error.error}
      agent={error.agent}
      attempted="Setting the agenda of a booked meeting from /calls"
    />{/if}
  <div class="flex justify-end gap-2">
    <Button type="button" variant="outline" disabled={busy} onclick={oncancel}>{m.calls_agenda_cancel()}</Button>
    <Button type="submit" disabled={busy} data-testid="meeting-agenda-save">{m.calls_agenda_save()}</Button>
  </div>
</form>
