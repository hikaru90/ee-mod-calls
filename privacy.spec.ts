import { TokenVerifier } from 'livekit-server-sdk'
import { describe, expect, it } from 'vitest'
import { CallsHub, type ChatFrame } from './hub'
import { callPeople } from './people'
import { fixture, testPrivacyView, TEST_LIVEKIT_ENV } from './test-fixtures'
import { withOwnName, type CallParticipant } from './ui/call-state'

/**
 * Privacy mode (coreApi 1.4.0): with it on, a member not on the admin's shown list reads "Hidden
 * person" wherever Calls shows their name to someone else — the call, its list, the in-call tiles
 * (LiveKit's name), chat, transcript, the Brain's answers and the shared recap, the guest page —
 * and "New meeting" leaves them out and shows no one's email. What is stored, rung and mailed
 * keeps real names. Off: everything as before.
 *
 * Fixture: ann, ben, cat, dan. With the mode on and ann + ben shown, cat and dan are hidden from
 * everyone but themselves.
 */

const verify = (token: string) => new TokenVerifier(TEST_LIVEKIT_ENV.LIVEKIT_API_KEY, TEST_LIVEKIT_ENV.LIVEKIT_API_SECRET).verify(token)
const audio = () => ({ bytes: new Uint8Array(3).fill(7), format: 'webm', durationMs: 30_000 })
const tokenOf = (url: string) => decodeURIComponent(url.split('/join/')[1]!)

function privateFixture(on: boolean) {
  const f = fixture()
  f.privacy.on = on
  f.privacy.shown = new Set(['ann', 'ben'])
  return f
}

/** A channel call in #general (ann, ben, cat), everyone in the room. */
async function liveChannel(f: ReturnType<typeof fixture>) {
  const call = await f.service.start(f.user('ann'), { contextKind: 'channel', contextId: 'ch-general' })
  for (const u of ['ben', 'cat']) await f.service.accept(u, call.id)
  for (const u of ['ann', 'ben', 'cat']) await f.service.applyWebhook({ kind: 'participant_joined', room: `ee-call-${call.id}`, identity: u })
  return call.id
}

const namesIn = (call: { participants: { userId: string; name: string }[] }) => Object.fromEntries(call.participants.map((p) => [p.userId, p.name]))

describe('privacy mode: names on calls', () => {
  it('off: everyone by name, as before', async () => {
    const f = privateFixture(false)
    const id = await liveChannel(f)
    expect(namesIn(await f.service.get('ann', id))).toEqual({ ann: 'Ann Example', ben: 'Ben Example', cat: 'Cat Example' })
  })

  it('on: a hidden member reads "Hidden person" to others — never to themself — in get, list and the live stream', async () => {
    const f = privateFixture(true)
    const id = await liveChannel(f)
    expect(namesIn(await f.service.get('ann', id))).toEqual({ ann: 'Ann Example', ben: 'Ben Example', cat: 'Hidden person' })
    expect(namesIn(await f.service.get('cat', id))).toEqual({ ann: 'Ann Example', ben: 'Ben Example', cat: 'Cat Example' })
    expect(namesIn((await f.service.list(f.user('ben')))[0]!)).toMatchObject({ cat: 'Hidden person' })
    const [view] = await f.service.liveViews('ben')
    expect(namesIn(view!.call)).toMatchObject({ cat: 'Hidden person' })
    const rec = (await f.store.get(id))!
    expect(namesIn((await f.service.viewFor('ann', rec))!.call)).toMatchObject({ cat: 'Hidden person' })
  })

  it('on: a hidden starter, who turned transcription off, is masked as starter and switcher', async () => {
    const f = privateFixture(true)
    const call = await f.service.start(f.user('cat'), { contextKind: 'channel', contextId: 'ch-general' })
    await f.service.setCallTranscription('cat', call.id, false)
    const seen = await f.service.get('ann', call.id)
    expect(seen.startedByName).toBe('Hidden person')
    expect(seen.transcriptionOff).toEqual({ by: 'cat', byName: 'Hidden person' })
    expect((await f.service.get('cat', call.id)).startedByName).toBe('Cat Example')
  })

  it('on: a shown member without a name reads "Unnamed person", never their email; off: their email, as before', async () => {
    const off = privateFixture(false)
    off.directory.people[1]!.name = ''
    const idOff = await liveChannel(off)
    expect(namesIn(await off.service.get('ann', idOff)).ben).toBe('ben@co.test')
    const on = privateFixture(true)
    on.directory.people[1]!.name = ''
    const idOn = await liveChannel(on)
    expect(namesIn(await on.service.get('ann', idOn)).ben).toBe('Unnamed person')
  })

  it('on: a meeting title made from its invitees names them as the starter is shown them', async () => {
    const f = privateFixture(true)
    const call = await f.service.start(f.user('ann'), { contextKind: 'meeting', userIds: ['ben', 'cat'] })
    expect(call.title).toBe('Meeting with Ben Example, Hidden person')
    const out = await f.service.schedule(f.user('ann'), { userIds: ['dan'], timeZone: 'Europe/Berlin' })
    expect(out.call.title).toBe('Meeting with Hidden person')
  })

  it('on: LiveKit names a hidden member "Hidden person" for the room; a shown one by name', async () => {
    const f = privateFixture(true)
    const id = await liveChannel(f)
    expect(await verify((await f.service.token('cat', id)).token)).toMatchObject({ sub: 'cat', name: 'Hidden person' })
    expect(await verify((await f.service.token('ann', id)).token)).toMatchObject({ sub: 'ann', name: 'Ann Example' })
  })

  it('on: the guest page and the guest’s view of the call mask a hidden host and colleagues', async () => {
    const f = privateFixture(true)
    const out = await f.service.schedule(f.user('cat'), { userIds: ['ann'], guests: ['kunde@example.org'], timeZone: 'Europe/Berlin' })
    const token = tokenOf(out.invitations[0]!.url)
    expect((await f.service.guestView(token)).hostName).toBe('Hidden person')
    const joined = await f.service.guestJoin(token, 'Kim Kunde')
    expect(namesIn(joined.call)).toMatchObject({ cat: 'Hidden person', ann: 'Ann Example' })
    expect(joined.call.startedByName).toBe('Hidden person')
    // The invitation itself is mail: it names its host as they are.
    expect(f.mail.sent[0]!.text).toContain('Cat Example')
  })
})

describe('privacy mode: chat and transcript', () => {
  it('on: a hidden member’s lines read "Hidden person" to others, in the chat, the transcript and the live stream; stored names stay', async () => {
    const f = privateFixture(true)
    const hub = new CallsHub(f.service)
    const pending: Promise<void>[] = []
    f.chat.onAdd = (seq) => pending.push(hub.dispatchChat(seq))
    const frames: Record<string, ChatFrame[]> = { ann: [], cat: [] }
    for (const u of ['ann', 'cat']) hub.subscribe(u, () => {}, (fr) => frames[u]!.push(fr))
    const id = await liveChannel(f)
    await f.service.postChat('cat', id, 'Hallo')
    while (pending.length) await pending.shift()
    f.speech.next('Wir machen das Angebot fertig.')
    await f.service.transcribeChunk('cat', id, audio())

    expect((await f.service.chat('ann', id)).messages.map((m) => m.authorName)).toEqual(['Hidden person'])
    expect((await f.service.chat('cat', id)).messages.map((m) => m.authorName)).toEqual(['Cat Example'])
    expect(frames.ann!.map((fr) => fr.data.message.authorName)).toEqual(['Hidden person'])
    expect(frames.cat!.map((fr) => fr.data.message.authorName)).toEqual(['Cat Example'])

    await f.service.end(f.user('ann'), id)
    const read = await f.service.transcript('ann', id)
    expect(read.segments.map((s) => s.speakerName)).toEqual(['Hidden person'])
    expect(read.chat.map((m) => m.authorName)).toEqual(['Hidden person'])
    expect((await f.service.transcript('cat', id)).segments.map((s) => s.speakerName)).toEqual(['Cat Example'])

    // Stored data keeps the real names.
    expect((await f.transcripts.list(id)).map((s) => s.speakerName)).toEqual(['Cat Example'])
    expect((await f.chat.list(id)).map((m) => m.authorName)).toEqual(['Cat Example'])
  })

  it('off: lines keep their authors’ names', async () => {
    const f = privateFixture(false)
    const id = await liveChannel(f)
    await f.service.postChat('cat', id, 'Hallo')
    expect((await f.service.chat('ann', id)).messages.map((m) => m.authorName)).toEqual(['Cat Example'])
  })

  it('on: the shared recap is written with a hidden member masked (every member reads it)', async () => {
    const f = privateFixture(true)
    const id = await liveChannel(f)
    f.speech.next('Wir machen das Angebot fertig.')
    await f.service.transcribeChunk('cat', id, audio())
    await f.service.end(f.user('ann'), id)
    f.brain.next('Decided: finish the offer.')
    await f.service.transcriptSummary('ann', id)
    expect(f.brain.recaps[0]!.people).toEqual(['Ann Example', 'Ben Example', 'Hidden person'])
    expect(f.brain.recaps[0]!.heard).toContain('Hidden person: Wir machen das Angebot fertig.')
    expect(f.brain.recaps[0]!.heard).not.toContain('Cat Example')
  })

  it('on: the Brain’s answer to a member reads the call as that member is shown it', async () => {
    const f = privateFixture(true)
    const id = await liveChannel(f)
    await f.service.setBrain('ann', id, true)
    f.clock.tick(30_000) // said while the Brain listened
    f.speech.next('Das Angebot geht morgen raus.')
    await f.service.transcribeChunk('cat', id, audio())
    f.brain.next('Tomorrow.')
    await f.service.askBrain('ann', id, 'When does the offer go out?')
    expect(f.brain.asks[0]!.people).toContain('Hidden person')
    expect(f.brain.asks[0]!.heard).toContain('Hidden person: Das Angebot geht morgen raus.')
    expect(f.brain.asks[0]!.heard).not.toContain('Cat Example')
  })
})

describe('privacy mode: the people "New meeting" offers (callPeople)', () => {
  const members = [
    { id: 'ann', name: 'Ann Example', email: 'ann@co.test', image: '/pic/ann' },
    { id: 'ben', name: '', email: 'ben@co.test', image: null },
    { id: 'cat', name: 'Cat Example', email: 'cat@co.test', image: '/pic/cat' },
  ]
  const ids = members.map((m) => m.id)

  it('off: everyone, by name else email, with their email', () => {
    expect(callPeople(members, testPrivacyView({ on: false, shown: new Set() }, ids, 'ann'))).toEqual([
      { id: 'ann', name: 'Ann Example', email: 'ann@co.test', image: '/pic/ann' },
      { id: 'ben', name: 'ben@co.test', email: 'ben@co.test', image: null },
      { id: 'cat', name: 'Cat Example', email: 'cat@co.test', image: '/pic/cat' },
    ])
  })

  it('on: hidden people left out, no one’s email, never an email as a name', () => {
    expect(callPeople(members, testPrivacyView({ on: true, shown: new Set(['ben']) }, ids, 'ann'))).toEqual([
      { id: 'ann', name: 'Ann Example', email: null, image: '/pic/ann' },
      { id: 'ben', name: 'Unnamed person', email: null, image: null },
    ])
  })
})

describe('withOwnName (the in-call tiles)', () => {
  const p = (identity: string, name: string, isLocal: boolean): CallParticipant => ({
    identity, name, isLocal, guest: false, micOn: true, cameraOn: false, speaking: false, camera: null, screen: null,
  })

  it('my own tile by the name the server shows me; everyone else keeps LiveKit’s name', () => {
    const call = { participants: [{ userId: 'cat', name: 'Cat Example' }, { userId: 'ann', name: 'Ann Example' }] }
    expect(withOwnName([p('cat', 'Hidden person', true), p('ann', 'Ann Example', false)], call).map((x) => x.name)).toEqual(['Cat Example', 'Ann Example'])
    expect(withOwnName([p('cat', 'Hidden person', true)], null).map((x) => x.name)).toEqual(['Hidden person'])
  })
})
