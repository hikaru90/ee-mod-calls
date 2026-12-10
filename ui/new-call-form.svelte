<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import Copy from '@lucide/svelte/icons/copy'
  import { shownProblemOf, type ScheduleCall, type ScheduleResult } from '$lib/calls/client'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import EventFormSections from '$lib/components/event-form/event-form-sections.svelte'
  import { isEmail, type EmailGuest } from '$lib/components/event-form/guest-picker.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import AgendaField from './agenda-field.svelte'
  import { agendaInput, type AgendaRow } from './agenda-view'

  /**
   * New call (Contribute proposal 844bab56). The default way is our own call
   * with guests by email: each guest gets a personal browser link (no
   * account, no install) that works from 15 minutes before the start until
   * 15 minutes after the end. Colleagues can be added too. Another
   * provider's link (Zoom, Teams, Google Meet …) is the second way: a
   * labelled field below, sent in the invitation instead of our link.
   *
   * Round 12-10: the form is the shared event form (who, title, when, where,
   * notes) the calendar's New event uses too; the notes go on the call's
   * calendar event.
   *
   * After scheduling, every guest's link is shown once to copy, with whether
   * the invitation was emailed (or why not).
   */
  type Person = { id: string; name: string; email: string; image: string | null }
  /** The agenda (wish round 12-10): optional points, set with the call. */
  let agendaRows = $state<AgendaRow[]>([])
  let {
    people,
    ownCallsAvailable,
    onschedule,
    ondone,
    onjoin,
  }: {
    /** Colleagues who can be invited (not me). */
    people: Person[]
    /** Our call server is set up; without it only another provider's link works. */
    ownCallsAvailable: boolean
    onschedule: (input: ScheduleCall) => Promise<ScheduleResult>
    ondone: () => void
    /** Wish 1f63200c: join the call I just started (its call tab). */
    onjoin: (call: ScheduleResult['call']) => void
  } = $props()

  const DURATIONS = [15, 30, 45, 60, 90, 120]

  let guestList = $state<EmailGuest[]>([])
  let invitees = $state<string[]>([])
  let title = $state('')
  let notes = $state('')
  let when = $state<'now' | 'later'>('now')
  let startsAt = $state('')
  let duration = $state(60)
  let externalUrl = $state('')
  let error = $state<ShownError | null>(null)
  let busy = $state(false)
  let done = $state<ScheduleResult | null>(null)
  let copied = $state<string | null>(null)
  let sections = $state<ReturnType<typeof EventFormSections> | null>(null)

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    if (busy) return
    sections?.commitGuests()
    error = null
    const guests = guestList.map((g) => g.email)
    const bad = guests.filter((g) => !isEmail(g))
    if (bad.length > 0) {
      error = { error: m.calls_form_not_an_email({ addresses: bad.join(', ') }), agent: null }
      return
    }
    if (guests.length === 0 && invitees.length === 0) {
      error = { error: m.calls_form_add_someone(), agent: null }
      return
    }
    const link = externalUrl.trim()
    if (!link && !ownCallsAvailable) {
      error = {
        error: m.calls_form_not_set_up(),
        agent: null,
      }
      return
    }
    let start: string | null = null
    if (when === 'later') {
      const d = new Date(startsAt)
      if (!startsAt || Number.isNaN(d.getTime())) {
        error = { error: m.calls_form_pick_start(), agent: null }
        return
      }
      start = d.toISOString()
    }
    busy = true
    try {
      done = await onschedule({
        guests,
        userIds: invitees,
        title: title.trim() || null,
        notes: notes.trim() || null,
        startsAt: start,
        durationMinutes: duration,
        externalUrl: link || null,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        agenda: agendaInput(agendaRows),
      })
    } catch (err) {
      error = shownProblemOf(err)
    } finally {
      busy = false
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      copied = url
    } catch (err) {
      error = {
        error: m.calls_form_copy_failed({ reason: err instanceof Error ? err.message : String(err) }),
        agent: null,
      }
    }
  }

  const startFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

{#if done}
  <div class="flex flex-col gap-4" data-testid="new-call-done-view">
    <div>
      <h2 class="text-base font-semibold">
        {done.call.externalUrl
          ? m.calls_form_invitations_ready()
          : when === 'now'
            ? m.calls_form_call_started()
            : m.calls_form_call_scheduled()}
      </h2>
      <p class="mt-1 text-sm text-muted-foreground">
        {done.call.title}{#if done.call.scheduledStart}
          · {startFmt.format(new Date(done.call.scheduledStart))}{/if}
      </p>
    </div>
    {#if done.calendar}
      <p
        class={['text-sm', done.calendar.state === 'failed' ? 'text-destructive' : 'text-muted-foreground']}
        data-testid="new-call-calendar"
      >
        {done.calendar.state === 'placed'
          ? m.calls_new_in_calendar()
          : done.calendar.state === 'off'
            ? m.calls_new_calendar_off()
            : m.calls_new_calendar_failed({ error: done.calendar.error })}
      </p>
    {/if}
    {#if !done.mailConfigured && done.invitations.length > 0}
      <p
        class="rounded-lg border border-border bg-foreground/[0.03] px-3 py-2 text-sm"
        role="status"
        data-testid="new-call-mail-off"
      >
        {m.calls_form_mail_off()}
      </p>
    {/if}
    {#if done.invitations.length > 0}
      <ul class="flex flex-col divide-y divide-border rounded-lg border border-border">
        {#each done.invitations as inv (inv.guestId)}
          <li class="flex items-center gap-3 px-3 py-2" data-testid="new-call-invitation">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium">{inv.email}</p>
              <p
                class={[
                  'truncate text-xs',
                  inv.error ? 'text-destructive' : 'text-muted-foreground',
                ]}
              >
                {inv.emailed
                  ? m.calls_form_emailed()
                  : inv.error
                    ? m.calls_form_not_sent({ error: inv.error })
                    : m.calls_form_not_emailed()}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={m.calls_form_copy_link_for({ email: inv.email })}
              onclick={() => copy(inv.url)}
            >
              {#if copied === inv.url}<Check class="size-4" aria-hidden="true" /> {m.calls_form_copied()}{:else}<Copy
                  class="size-4"
                  aria-hidden="true"
                /> {m.calls_form_copy_link()}{/if}
            </Button>
          </li>
        {/each}
      </ul>
      {#if !done.call.externalUrl}
        <p class="text-xs text-muted-foreground">
          {m.calls_form_link_window()}
        </p>
      {/if}
    {/if}
    {#if error}<ErrorNotice
        testid="new-call-error"
        error={error.error}
        agent={error.agent}
        attempted="Setting up a call in the New call dialog"
      />{/if}
    <div class="flex justify-end gap-2">
      {#if when === 'now' && !done.call.externalUrl}
        <Button
          type="button"
          class="bg-emerald-600 text-white hover:bg-emerald-700"
          onclick={() => done && onjoin(done.call)}
          data-testid="new-call-join">{m.calls_new_join()}</Button
        >
      {/if}
      <Button type="button" variant={when === 'now' && !done.call.externalUrl ? 'outline' : 'default'} onclick={ondone} data-testid="new-call-done">{m.calls_form_done()}</Button>
    </div>
  </div>
{:else}
  <form onsubmit={submit} class="flex flex-col gap-4" data-testid="new-call-form" novalidate>
    <EventFormSections
      bind:this={sections}
      idPrefix="new-call"
      {people}
      bind:emails={guestList}
      bind:memberIds={invitees}
      guestHint={m.calls_form_guests_hint()}
      bind:title
      titleLabel={m.calls_form_title_label()}
      titlePlaceholder={m.calls_form_title_placeholder()}
      titleMax={200}
      bind:notes
      notesMax={5000}
    >
      {#snippet whenSection()}
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-1.5 text-sm font-medium">{m.calls_form_when()}</legend>
          <div class="flex flex-wrap items-center gap-4 text-sm">
            <label class="flex items-center gap-1.5"
              ><input type="radio" name="new-call-when" value="now" bind:group={when} /> {m.calls_form_now()}</label
            >
            <label class="flex items-center gap-1.5"
              ><input type="radio" name="new-call-when" value="later" bind:group={when} /> {m.calls_form_later()}</label
            >
          </div>
          <div class="flex flex-wrap gap-3">
            {#if when === 'later'}
              <div class="flex flex-col gap-1.5">
                <Label for="new-call-start">{m.calls_form_starts()}</Label>
                <Input id="new-call-start" type="datetime-local" bind:value={startsAt} class="w-auto" />
              </div>
            {/if}
            <div class="flex flex-col gap-1.5">
              <Label for="new-call-duration">{m.calls_form_duration()}</Label>
              <select
                id="new-call-duration"
                class="h-9 rounded-md border border-input bg-background px-2 text-sm"
                bind:value={duration}
              >
                {#each DURATIONS as mins (mins)}<option value={mins}
                    >{mins < 60
                      ? m.calls_form_minutes({ count: mins })
                      : mins % 60 === 0
                        ? m.calls_form_hours({ count: mins / 60 })
                        : m.calls_form_hours_minutes({ hours: Math.floor(mins / 60), minutes: mins % 60 })}</option
                  >{/each}
              </select>
            </div>
          </div>
        </fieldset>
      {/snippet}
      {#snippet whereSection()}
        <div class="flex flex-col gap-1.5">
          <Label for="new-call-external">{m.calls_form_external_label()}</Label>
          <Input id="new-call-external" type="url" bind:value={externalUrl} placeholder="https://" />
          <p class="text-xs text-muted-foreground">
            {m.calls_form_external_hint()}
          </p>
        </div>
      {/snippet}
      {#snippet extraSections()}
        <div class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{m.calls_agenda_form_label()}</span>
          <AgendaField bind:rows={agendaRows} />
        </div>
      {/snippet}
    </EventFormSections>

    {#if error}<ErrorNotice
        testid="new-call-error"
        error={error.error}
        agent={error.agent}
        attempted="Setting up a call in the New call dialog"
      />{/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="outline" onclick={ondone}>{m.calls_form_cancel()}</Button>
      <Button type="submit" disabled={busy} data-testid="new-call-submit"
        >{when === 'later' ? m.calls_form_schedule() : m.calls_form_start_call()}</Button
      >
    </div>
  </form>
{/if}
