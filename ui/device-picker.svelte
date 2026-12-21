<script lang="ts">
  import type { ActiveCall } from './active-call.svelte'
  import X from '@lucide/svelte/icons/x'
  import { Button, Heading } from 'eigen-sdk/official/ui'
  import type { DeviceKind } from '../published/devices'
  import { shownProblemOf, type CallPeopleClient } from '../published/client'
  import { m } from './m'
  import { VIDEO_QUALITIES, VIDEO_QUALITY_LABEL, type VideoQuality } from './media-settings'

  /**
   * Microphone, speaker and camera for the live call (Contribute round 4).
   * The lists come from the browser (refreshed on devicechange); a choice
   * switches the call at once and is remembered in this browser. Where the
   * browser cannot route sound to a chosen speaker (no setSinkId, e.g. Safari
   * on iPhone), it says so instead of hiding the speaker.
   */
  let {
    active,
    onclose,
    people = null,
  }: {
    active: ActiveCall
    onclose: () => void
    /** The company's noise suppression switch (wish 94e80c70): shown to admins (active.moderator) only. */
    people?: Pick<CallPeopleClient, 'setNoiseSuppression'> | null
  } = $props()

  let companyBusy = $state(false)
  let companyError = $state<string | null>(null)

  async function setCompanyNoise(on: boolean) {
    if (!people) return
    companyBusy = true
    companyError = null
    try {
      const saved = await people.setNoiseSuppression(on)
      await active.companyNoiseChanged(saved.noiseSuppression)
    } catch (err) {
      companyError = shownProblemOf(err).error
    } finally {
      companyBusy = false
    }
  }

  const ROWS: Array<{ kind: DeviceKind; label: () => string; none: () => string }> = [
    { kind: 'audioinput', label: m.calls_device_microphone, none: m.calls_device_no_microphone },
    { kind: 'audiooutput', label: m.calls_device_speaker, none: m.calls_device_no_speaker },
    { kind: 'videoinput', label: m.calls_device_camera, none: m.calls_device_no_camera },
  ]

  async function choose(kind: DeviceKind, e: Event & { currentTarget: HTMLSelectElement }) {
    const select = e.currentTarget
    await active.chooseDevice(kind, select.value)
    // A device that did not switch: show the one still in use again.
    const inUse = active.selected[kind]
    if (inUse !== null && select.value !== inUse) select.value = inUse
  }
</script>

<div
  class="w-full rounded-xl border border-white/10 bg-neutral-900 p-3 text-sm text-neutral-50 shadow-xl"
  role="group"
  aria-label={m.calls_device_group()}
  data-testid="call-devices"
>
  <div class="mb-2 flex items-center justify-between">
    <Heading level={3} as="p" class="text-neutral-400">{m.calls_view_devices()}</Heading>
    <Button
      variant="ghost"
      size="icon-xs"
      class="text-neutral-400 hover:bg-white/10 hover:text-white"
      aria-label={m.calls_device_close()}
      onclick={onclose}><X /></Button
    >
  </div>
  <div class="flex flex-col gap-3">
    {#each ROWS as row (row.kind)}
      <div class="flex flex-col gap-1">
        <label for="call-device-{row.kind}" class="text-xs font-medium text-neutral-300"
          >{row.label()}</label
        >
        {#if row.kind === 'audiooutput' && !active.canChooseSpeaker}
          <p class="text-xs text-neutral-400" data-testid="call-speaker-unsupported">
            {m.calls_device_speaker_unsupported()}
          </p>
        {:else if active.devices[row.kind].length === 0}
          <p class="text-xs text-neutral-400" data-testid="call-device-none" data-kind={row.kind}>
            {row.none()}
          </p>
        {:else}
          <select
            id="call-device-{row.kind}"
            class="h-9 w-full min-w-0 rounded-md border border-white/15 bg-neutral-800 px-2 text-sm text-white focus:border-white/40 focus:outline-none"
            value={active.selected[row.kind]}
            onchange={(e) => choose(row.kind, e)}
            data-testid="call-device-{row.kind}"
          >
            {#each active.devices[row.kind] as d (d.id)}
              <option value={d.id}>{d.label}</option>
            {/each}
          </select>
        {/if}
      </div>
    {/each}
  </div>
  <div class="mt-3 flex flex-col gap-3 border-t border-white/10 pt-3" data-testid="call-quality">
    <div class="flex flex-col gap-1">
      <label for="call-video-quality" class="text-xs font-medium text-neutral-300"
        >{m.calls_device_video_quality()}</label
      >
      <select
        id="call-video-quality"
        class="h-9 w-full min-w-0 rounded-md border border-white/15 bg-neutral-800 px-2 text-sm text-white focus:border-white/40 focus:outline-none"
        value={active.media.videoQuality}
        onchange={(e) => active.setMedia({ videoQuality: e.currentTarget.value as VideoQuality })}
        data-testid="call-video-quality"
      >
        {#each VIDEO_QUALITIES as q (q)}
          <option value={q}>{VIDEO_QUALITY_LABEL[q]}</option>
        {/each}
      </select>
    </div>
    <label class="flex items-start gap-2 text-xs text-neutral-300">
      <input
        type="checkbox"
        class="mt-0.5"
        checked={active.media.noiseCancellation && active.companyNoiseSuppression}
        disabled={!active.companyNoiseSuppression}
        onchange={(e) => active.setMedia({ noiseCancellation: e.currentTarget.checked })}
        data-testid="call-noise-cancellation"
      />
      <span
        ><span class="block text-sm font-medium text-white">{m.calls_device_noise()}</span>{active.companyNoiseSuppression
          ? m.calls_device_noise_hint()
          : m.calls_device_noise_company_off()}</span
      >
    </label>
    {#if people && active.moderator}
      <label class="flex items-start gap-2 text-xs text-neutral-300">
        <input
          type="checkbox"
          class="mt-0.5"
          checked={active.companyNoiseSuppression}
          disabled={companyBusy}
          onchange={(e) => setCompanyNoise(e.currentTarget.checked)}
          data-testid="call-company-noise"
        />
        <span
          ><span class="block text-sm font-medium text-white">{m.calls_device_company_noise()}</span>{m.calls_device_company_noise_hint()}</span
        >
      </label>
      {#if companyError}
        <p class="text-xs text-amber-300" role="alert" data-testid="call-company-noise-error">{companyError}</p>
      {/if}
    {/if}
  </div>
  {#if active.deviceProblem}
    <div
      class="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 p-2 text-xs"
      role="alert"
      data-testid="call-device-problem"
    >
      <p class="min-w-0 flex-1">{active.deviceProblem}</p>
      <Button
        variant="ghost"
        size="icon-xs"
        class="text-neutral-400 hover:bg-white/10 hover:text-white"
        aria-label={m.calls_view_dismiss()}
        onclick={() => active.dismissDeviceProblem()}><X /></Button
      >
    </div>
  {/if}
</div>
