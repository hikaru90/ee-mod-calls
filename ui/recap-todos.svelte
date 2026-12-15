<script lang="ts">
  import ListChecks from '@lucide/svelte/icons/list-checks'
  import Check from '@lucide/svelte/icons/check'
  import { Checkbox, ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import { shownProblemOf } from '../published/client'
  import type { RecapTodoDto } from '../recap-todos'
  import type { RecapTodosClient } from './recap-todos-client'
  import { m } from './m'

  /**
   * "To-dos übernehmen" under a call's shared recap (owner, 2026-12-15): the button reads the recap's
   * to-dos (calls.recap_todos), the person ticks the ones they take — the free ones start ticked —
   * and each becomes their own task (calls.recap_todos_take, Memory's task tool as them). A to-do
   * somebody already took shows as theirs or "already a task" and can't be ticked. Nothing becomes
   * a task until they click. `tone`: the dark call view or a light page.
   */
  let {
    callId,
    client,
    tone = 'light',
  }: {
    callId: string
    client: RecapTodosClient
    tone?: 'dark' | 'light'
  } = $props()

  let todos = $state<RecapTodoDto[] | null>(null)
  let picked = $state<Record<string, boolean>>({})
  let busy = $state(false)
  let made = $state<number | null>(null)
  let problem = $state<ShownError | null>(null)

  const pickedIds = $derived(todos ? todos.filter((t) => t.taken === null && picked[t.id]).map((t) => t.id) : [])
  const muted = $derived(tone === 'dark' ? 'text-neutral-400' : 'text-muted-foreground')

  function show(list: RecapTodoDto[]) {
    todos = list
    picked = Object.fromEntries(list.filter((t) => t.taken === null).map((t) => [t.id, picked[t.id] ?? true]))
  }

  async function open() {
    busy = true
    problem = null
    try {
      show((await client.list(callId)).todos)
    } catch (err) {
      problem = shownProblemOf(err)
    } finally {
      busy = false
    }
  }

  async function take() {
    busy = true
    problem = null
    try {
      const out = await client.take(callId, pickedIds)
      made = out.taken.length
      show(out.todos)
    } catch (err) {
      problem = shownProblemOf(err)
    } finally {
      busy = false
    }
  }
</script>

<div class="flex w-full flex-col gap-2" data-testid="calls-recap-todos">
  {#if todos === null}
    <button
      type="button"
      class={[
        'inline-flex h-7 w-fit items-center gap-1 rounded-full px-2.5 text-xs font-medium disabled:opacity-50',
        tone === 'dark' ? 'bg-white/10 text-neutral-50 hover:bg-white/15' : 'bg-foreground/[0.06] hover:bg-foreground/[0.1]',
      ]}
      disabled={busy}
      data-testid="calls-recap-todos-open"
      onclick={open}
      ><ListChecks class="size-3.5" aria-hidden="true" />{busy ? m.calls_todos_reading() : m.calls_todos_open()}</button
    >
  {:else if todos.length === 0}
    <p class={['text-xs', muted]} data-testid="calls-recap-todos-none">{m.calls_todos_none()}</p>
  {:else}
    <ul class="flex flex-col gap-1.5" data-testid="calls-recap-todos-list">
      {#each todos as t (t.id)}
        <li class="flex items-start gap-2 text-sm" data-testid="calls-recap-todo">
          {#if t.taken === null}
            <Checkbox
              id={`recap-todo-${t.id}`}
              class="mt-0.5"
              checked={picked[t.id] ?? false}
              onCheckedChange={(v: boolean) => (picked[t.id] = v)}
              disabled={busy}
            />
            <label for={`recap-todo-${t.id}`} class="cursor-pointer">{t.text}</label>
          {:else}
            <Check class={['mt-0.5 size-4 shrink-0', muted]} aria-hidden="true" />
            <span class="flex flex-col">
              <span class={muted}>{t.text}</span>
              <span class={['text-xs', muted]} data-testid="calls-recap-todo-taken"
                >{t.taken === 'me' ? m.calls_todos_taken_me() : m.calls_todos_taken_other()}</span
              >
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    <div class="flex flex-wrap items-center gap-3">
      {#if todos.some((t) => t.taken === null)}
        <button
          type="button"
          class={[
            'inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold disabled:opacity-50',
            tone === 'dark' ? 'bg-white text-neutral-900 hover:bg-white/90' : 'bg-foreground text-background hover:bg-foreground/90',
          ]}
          disabled={busy || pickedIds.length === 0}
          data-testid="calls-recap-todos-take"
          onclick={take}>{busy
            ? m.calls_todos_making()
            : pickedIds.length === 0
              ? m.calls_todos_take_none()
              : m.calls_todos_take({ count: pickedIds.length })}</button
        >
      {/if}
      {#if made !== null}
        <span class={['text-xs', muted]} data-testid="calls-recap-todos-made">{m.calls_todos_made({ count: made })}</span>
      {/if}
    </div>
  {/if}
  {#if problem}
    <ErrorNotice
      testid="calls-recap-todos-problem"
      error={problem.error}
      agent={problem.agent}
      attempted="Taking the to-dos of a call’s summary as tasks"
    />
  {/if}
</div>
