<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import ListChecks from '@lucide/svelte/icons/list-checks'
  import Pencil from '@lucide/svelte/icons/pencil'
  import SkipForward from '@lucide/svelte/icons/skip-forward'
  import { onDestroy, onMount } from 'svelte'
  import { shownProblemOf, type AgendaClient, type CallDto } from '../published/client'
  import { Button, Checkbox, ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import { m } from './m'
  import { AgendaField } from 'eigen-sdk/official/ui'
  import { agendaInput, countdown, elapsedSeconds, overrun, rowsOf, runningOf, stopwatch, upNext, type AgendaRow } from './agenda-view'

  /**
   * The call's agenda over the stage (wish round 12-10): small and collapsible
   * in a corner. Collapsed: the running point and its stopwatch. Open: every
   * point with its tick, the running one's time against its plan, "Next" (the
   * time cut, anyone in the call) and — for a member — the editor. Every
   * action goes through the calls.agenda_* tools' routes; the call that comes
   * back (and every change by others, on the calls stream) arrives as `call`.
   */
  let {
    call,
    client,
    onchange,
  }: {
    call: CallDto
    client: AgendaClient
    /** The call as it is after my action (the stream brings it too). */
    onchange: (call: CallDto) => void
  } = $props()

  let open = $state(false)
  let editing = $state(false)
  let rows = $state<AgendaRow[]>([])
  let busy = $state(false)
  let error = $state<ShownError | null>(null)
  let nowMs = $state(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined

  onMount(() => {
    open = call.agenda.length > 0
    timer = setInterval(() => (nowMs = Date.now()), 1000)
  })
  onDestroy(() => clearInterval(timer))

  const agenda = $derived(call.agenda)
  const running = $derived(runningOf(agenda))
  const next = $derived(upNext(agenda))

  async function run(action: () => Promise<CallDto>) {
    busy = true
    error = null
    try {
      onchange(await action())
    } catch (err) {
      error = shownProblemOf(err)
    } finally {
      busy = false
    }
  }

  const startNext = () => run(() => client.next(call.id))
  const tick = (id: string, done: boolean) => run(() => client.tick(call.id, id, done))

  function edit() {
    rows = rowsOf(agenda)
    editing = true
    open = true
  }

  async function save() {
    const set = client.set
    if (!set) return
    await run(() => set(call.id, agendaInput(rows)))
    if (!error) editing = false
  }
</script>

<div
  class="pointer-events-auto w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-white/10 bg-neutral-900/90 text-sm text-neutral-100 shadow-lg backdrop-blur"
  data-testid="call-agenda"
>
  <div class="flex items-center gap-2 px-3 py-2">
    <ListChecks class="size-4 shrink-0 text-neutral-400" aria-hidden="true" />
    {#if running}
      <span class="min-w-0 flex-1 truncate font-medium" data-testid="call-agenda-current">{running.title}</span>
      <span
        class={['shrink-0 tabular-nums', overrun(running, nowMs) ? 'text-amber-300' : 'text-neutral-300']}
        data-testid="call-agenda-stopwatch"
>{countdown(running, nowMs)}</span
      >
    {:else}
      <span class="min-w-0 flex-1 truncate text-neutral-300">{m.calls_agenda_title()}</span>
    {/if}
    <Button
      variant="ghost"
      size="icon-xs"
      class="shrink-0 text-neutral-400 hover:bg-white/10 hover:text-white"
      aria-expanded={open}
      aria-label={open ? m.calls_agenda_collapse() : m.calls_agenda_expand()}
      data-testid="call-agenda-toggle"
      onclick={() => (open = !open)}
      >{#if open}<ChevronDown />{:else}<ChevronUp />{/if}</Button
    >
  </div>

  {#if open}
    <div class="flex flex-col gap-2 border-t border-white/10 px-3 py-2">
      {#if editing}
        <AgendaField bind:rows dark />
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="xs" class="text-neutral-300 hover:bg-white/10 hover:text-white" onclick={() => (editing = false)}
            >{m.calls_agenda_cancel()}</Button
          >
          <Button
            variant="secondary"
            size="xs"
            disabled={busy}
            data-testid="call-agenda-save"
            onclick={save}>{m.calls_agenda_save()}</Button
          >
        </div>
      {:else}
        {#if agenda.length === 0}
          <p class="type-small text-neutral-400">{m.calls_agenda_empty()}</p>
        {/if}
        <ol class="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
          {#each agenda as p (p.id)}
            <li class="flex items-center gap-2" data-testid="call-agenda-point" data-done={p.doneAt !== null}>
              <Checkbox
                class="border-white/25 hover:border-white/60 data-checked:border-white/60 data-checked:bg-white/80 data-checked:text-neutral-900"
                checked={p.doneAt !== null}
                aria-label={p.doneAt ? m.calls_agenda_untick({ title: p.title }) : m.calls_agenda_tick({ title: p.title })}
                title={p.doneByTranscript ? m.calls_agenda_done_by_transcript() : p.doneByName ? m.calls_agenda_done_by({ name: p.doneByName }) : undefined}
                disabled={busy}
                data-testid="call-agenda-tick"
                onCheckedChange={(on) => tick(p.id, on)}
              />
              <span
                class={[
                  'min-w-0 flex-1 truncate',
                  p === running ? 'font-medium text-white' : p.doneAt ? 'text-neutral-500 line-through' : 'text-neutral-300',
                ]}>{p.title}</span
              >
              <span class="shrink-0 text-xs text-neutral-500 tabular-nums">
                {#if p.startedAt}{stopwatch(elapsedSeconds(p, nowMs))}{/if}{#if p.plannedMinutes !== null}{p.startedAt ? ' / ' : ''}{m.calls_agenda_planned({
                    minutes: p.plannedMinutes,
                  })}{/if}
              </span>
            </li>
          {/each}
        </ol>
        <div class="flex items-center gap-2">
          {#if next || running}
            <Button
              variant="secondary"
              size="xs"
              disabled={busy}
              data-testid="call-agenda-next"
              onclick={startNext}
              ><SkipForward aria-hidden="true" />
              {next ? (running ? m.calls_agenda_next({ title: next.title }) : m.calls_agenda_start({ title: next.title })) : m.calls_agenda_finish()}</Button
            >
          {/if}
          {#if client.set}
            <Button
              variant="ghost"
              size="xs"
              class="ml-auto text-neutral-400 hover:bg-white/10 hover:text-white"
              data-testid="call-agenda-edit"
              onclick={edit}><Pencil aria-hidden="true" /> {m.calls_agenda_edit()}</Button
            >
          {/if}
        </div>
      {/if}
      {#if error}
        <ErrorNotice class="text-xs" error={error.error} agent={error.agent} attempted="Changing the agenda of a call" />
      {/if}
    </div>
  {/if}
</div>
