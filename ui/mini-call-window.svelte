<script lang="ts">
  import type { ActiveCall } from './active-call.svelte'
  import Mic from '@lucide/svelte/icons/mic'
  import MicOff from '@lucide/svelte/icons/mic-off'
  import PhoneOff from '@lucide/svelte/icons/phone-off'
  import Video from '@lucide/svelte/icons/video'
  import VideoOff from '@lucide/svelte/icons/video-off'
  import { Button } from 'eigen-sdk/official/ui'
  import { tilesOf } from './call-state'
  import CallTile from './call-tile.svelte'
  import { gridLayout } from './layout'
  import { m } from './m'

  /**
   * The call in its mini window (mini-call.svelte.ts, Document
   * Picture-in-Picture): everyone in the call — not only who speaks — in a
   * grid sized to the window, whoever speaks ringed; shared screens first,
   * the others next, me last. Under it: my microphone, my camera, hang up.
   * The same ActiveCall as the call tab, so both show the same call.
   */
  let { active, onhangup }: { active: ActiveCall; onhangup: () => void } = $props()

  const GAP = 4
  let w = $state(0)
  let h = $state(0)
  const s = $derived(active.state)
  const tiles = $derived.by(() => {
    const all = tilesOf(active.participants)
    const cameras = all.filter((t) => t.kind === 'camera')
    return [
      ...all.filter((t) => t.kind === 'screen'),
      ...cameras.filter((t) => !t.isLocal),
      ...cameras.filter((t) => t.isLocal),
    ]
  })
  const grid = $derived(gridLayout({ width: w, height: h, count: tiles.length, gap: GAP }))
</script>

<div class="flex h-screen w-screen flex-col bg-neutral-950 p-1 text-neutral-50" data-testid="call-mini">
  <div class="min-h-0 flex-1" bind:clientWidth={w} bind:clientHeight={h}>
    <div
      class="flex size-full flex-wrap content-center items-center justify-center"
      style="gap:{GAP}px"
      data-testid="call-mini-grid"
      data-columns={grid.columns}
    >
      {#each tiles as t (t.key)}
        <CallTile
          tile={t}
          size="small"
          fit={t.kind === 'screen' ? 'contain' : 'cover'}
          emphasised={t.kind === 'camera' && t.identity === active.speaker}
          style="width:{grid.tileWidth}px;height:{grid.tileHeight}px"
        />
      {/each}
    </div>
  </div>
  <div class="flex shrink-0 items-center justify-center gap-2 pt-1">
    <Button
      variant={s.mic ? 'ghost' : 'secondary'}
      size="icon"
      class={['rounded-full', s.mic && 'bg-white/15 text-white hover:bg-white/25 hover:text-white']}
      aria-label={s.mic ? m.calls_view_mute() : m.calls_view_unmute()}
      title={s.mic ? m.calls_view_mute() : m.calls_view_unmute()}
      aria-pressed={!s.mic}
      disabled={s.phase !== 'connected'}
      data-testid="call-mini-mic"
      onclick={() => active.turn('microphone', !s.mic)}
      >{#if s.mic}<Mic />{:else}<MicOff />{/if}</Button
    >
    <Button
      variant={s.camera ? 'ghost' : 'secondary'}
      size="icon"
      class={['rounded-full', s.camera && 'bg-white/15 text-white hover:bg-white/25 hover:text-white']}
      aria-label={s.camera ? m.calls_view_camera_off() : m.calls_view_camera_on()}
      title={s.camera ? m.calls_view_camera_off() : m.calls_view_camera_on()}
      aria-pressed={!s.camera}
      disabled={s.phase !== 'connected'}
      data-testid="call-mini-camera"
      onclick={() => active.turn('camera', !s.camera)}
      >{#if s.camera}<Video />{:else}<VideoOff />{/if}</Button
    >
    <Button
      variant="destructive"
      class="w-11 rounded-full bg-red-600 text-white hover:bg-red-700"
      aria-label={m.calls_view_hang_up()}
      title={m.calls_view_hang_up()}
      data-testid="call-mini-hangup"
      onclick={onhangup}><PhoneOff /></Button
    >
  </div>
</div>
