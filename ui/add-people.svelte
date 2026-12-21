<script lang="ts">
  import SearchIcon from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import { SvelteSet } from 'svelte/reactivity'
  import type { CallDto, CallPeopleClient } from '../published/client'
  import { shownProblemOf } from '../published/client'
  import { ErrorNotice, UserAvatar } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import { m } from './m'

  /**
   * "Add people" in a live call (wish 521aa770): the company's members who are not in it, each rung
   * into the call with one click (calls.invite_members) — they get the incoming call and join with
   * one click. Someone ringing shows it; the list filters by name as you type.
   */
  let {
    call,
    me,
    members,
    client,
    onchange,
    onclose,
  }: {
    call: CallDto
    me: string
    members: { id: string; name: string; image: string | null }[]
    client: Pick<CallPeopleClient, 'inviteMembers'>
    onchange: (call: CallDto) => void
    onclose: () => void
  } = $props()

  let filter = $state('')
  let error = $state<ShownError | null>(null)
  const rung = new SvelteSet<string>()
  const busy = new SvelteSet<string>()

  const inCall = $derived(new Set(call.participants.filter((p) => p.inRoom).map((p) => p.userId)))
  const offered = $derived(members.filter((p) => p.id !== me && !inCall.has(p.id)))
  const shown = $derived(
    filter.trim() === ''
      ? offered
      : offered.filter((p) => p.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())),
  )

  async function ring(userId: string) {
    error = null
    busy.add(userId)
    try {
      onchange(await client.inviteMembers(call.id, [userId]))
      rung.add(userId)
    } catch (err) {
      error = shownProblemOf(err)
    } finally {
      busy.delete(userId)
    }
  }
</script>

<div
  class="w-full rounded-xl border border-white/10 bg-neutral-900 p-3 text-sm text-neutral-50 shadow-xl"
  data-testid="call-add-people"
>
  <div class="mb-2 flex items-center justify-between">
    <p class="text-xs font-semibold tracking-wide text-neutral-400 uppercase">{m.calls_view_add_people()}</p>
    <button
      type="button"
      class="grid size-7 place-items-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white"
      aria-label={m.calls_view_close_add_people()}
      onclick={onclose}><X class="size-4" /></button
    >
  </div>
  {#if offered.length === 0}
    <p class="text-xs text-neutral-400" data-testid="call-add-people-empty">{m.calls_view_add_people_empty()}</p>
  {:else}
    {#if offered.length > 6}
      <div class="relative mb-2 w-full">
        <SearchIcon class="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <input
          type="search"
          class="surface-rim h-8 w-full min-w-0 rounded-md bg-card pr-3 pl-9 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={m.calls_view_add_people_title()}
          bind:value={filter}
          data-testid="call-add-people-filter"
        />
      </div>
    {/if}
    <ul class="flex max-h-64 flex-col gap-1 overflow-y-auto">
      {#each shown as p (p.id)}
        <li class="flex items-center gap-2" data-testid="call-add-person" data-user={p.id}>
          <UserAvatar name={p.name} image={p.image} size="sm" round class="shrink-0" />
          <span class="min-w-0 flex-1 truncate">{p.name}</span>
          <button
            type="button"
            class="shrink-0 rounded-md bg-white/15 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/25 disabled:opacity-50"
            disabled={busy.has(p.id) || rung.has(p.id)}
            onclick={() => ring(p.id)}
            data-testid="call-add-person-ring"
            >{rung.has(p.id) ? m.calls_view_add_people_ringing() : m.calls_view_add_people_ring()}</button
          >
        </li>
      {/each}
    </ul>
  {/if}
  {#if error}
    <ErrorNotice class="mt-2" error={error.error} agent={error.agent} attempted="Ringing a colleague into a call" />
  {/if}
</div>
