import { describe, expect, it } from 'vitest'
import { RING_TIMEOUT_MS } from './state'
import { fixture } from './test-fixtures'

/** A DM call ann ↔ ben, both in the room. */
async function liveDmCall() {
  const f = fixture()
  const call = await f.service.start(f.user('ann'), { contextKind: 'dm', contextId: 'dm-ann-ben' })
  const room = `ee-call-${call.id}`
  await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ann' })
  await f.service.accept('ben', call.id)
  await f.service.applyWebhook({ kind: 'participant_joined', room, identity: 'ben' })
  return { ...f, call, room }
}

describe('adding colleagues to a live call (wish 521aa770)', () => {
  it('rings a member outside the conversation; they may accept and join', async () => {
    const f = await liveDmCall()
    f.clock.tick(RING_TIMEOUT_MS * 3) // long after the call's own ring window
    const after = await f.service.inviteMembers('ann', f.call.id, ['dan'])
    expect(after.participants.find((p) => p.userId === 'dan')).toMatchObject({ response: 'none', inRoom: false })
    expect(f.rings.at(-1)).toMatchObject({ kind: 'ringing', callId: f.call.id, userIds: ['dan'] })
    await f.service.accept('dan', f.call.id)
    expect((await f.service.token('dan', f.call.id)).identity).toBe('dan')
  })

  it('someone already in the call is left as they are; unknown people and outsiders are refused', async () => {
    const f = await liveDmCall()
    const ringsBefore = f.rings.length
    await f.service.inviteMembers('ann', f.call.id, ['ben'])
    expect(f.rings.length).toBe(ringsBefore)
    await expect(f.service.inviteMembers('ann', f.call.id, ['ghost'])).rejects.toMatchObject({ code: 'invalid' })
    await expect(f.service.inviteMembers('ann', f.call.id, [])).rejects.toMatchObject({ code: 'invalid' })
    await expect(f.service.inviteMembers('cat', f.call.id, ['dan'])).rejects.toMatchObject({ code: 'not_found' })
  })

  it('only someone who joined the call adds people', async () => {
    const f = fixture()
    const call = await f.service.start(f.user('ben'), { contextKind: 'channel', contextId: 'ch-general' })
    await expect(f.service.inviteMembers('cat', call.id, ['dan'])).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('muting in a call (wishes 94e80c70, db060e0b)', () => {
  it('anyone mutes themselves; muting someone else is for admins', async () => {
    const f = await liveDmCall()
    await f.service.muteParticipant('ann', f.call.id, 'ann')
    expect(f.muted).toEqual([[f.room, 'ann']])
    await expect(f.service.muteParticipant('ann', f.call.id, 'ben')).rejects.toMatchObject({ code: 'forbidden' })
    f.directory.roles.set('ann', 'admin')
    await f.service.muteParticipant('ann', f.call.id, 'ben')
    expect(f.muted.at(-1)).toEqual([f.room, 'ben'])
  })

  it('someone not in the room cannot be muted', async () => {
    const f = await liveDmCall()
    f.directory.roles.set('ann', 'owner')
    await expect(f.service.muteParticipant('ann', f.call.id, 'cat')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('the join token says whether I moderate', async () => {
    const f = await liveDmCall()
    expect((await f.service.token('ben', f.call.id)).moderator).toBe(false)
    f.directory.roles.set('ben', 'admin')
    expect((await f.service.token('ben', f.call.id)).moderator).toBe(true)
  })
})

describe("the company's noise suppression (wish 94e80c70)", () => {
  it('admins switch it; every join token carries it; members only read it', async () => {
    const f = await liveDmCall()
    expect(await f.service.settings('ben')).toEqual({ noiseSuppression: true })
    await expect(f.service.setNoiseSuppression('ben', false)).rejects.toMatchObject({ code: 'forbidden' })
    f.directory.roles.set('ann', 'admin')
    expect(await f.service.setNoiseSuppression('ann', false)).toEqual({ noiseSuppression: false })
    expect((await f.service.token('ben', f.call.id)).noiseSuppression).toBe(false)
    await expect(f.service.setNoiseSuppression('ann', 'no')).rejects.toMatchObject({ code: 'invalid' })
    await expect(f.service.settings('stranger')).rejects.toMatchObject({ code: 'forbidden' })
  })
})
