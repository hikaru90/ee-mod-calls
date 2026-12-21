import { describe, expect, it } from 'vitest'
import { BRAIN_CALL_SYSTEM_PROMPT, BRAIN_RECAP_SYSTEM_PROMPT, MAX_RECAP_TOPIC_CHARS } from './brain'
import { assertOutputScript, EmptyReplyError } from 'eigen-sdk/official'
import { createLiveBrain, replyText, type LiveBrainDeps } from './brain-live'

/**
 * The live Company Brain: the assistant's answer path, run as the asker —
 * their Memory through composeAnswer and one gateway completion, both inside
 * their row-level-security session on the company's AI provider, the text
 * declared as Memory (never logged). Everything external is faked here.
 */

function fakes(opts: { memory?: string; reply?: string; language?: string } = {}) {
  const log: string[] = []
  let scope: string | null = null
  const completions: Parameters<LiveBrainDeps['complete']>[0][] = []
  const deps: LiveBrainDeps = {
    onCompanyProvider: async (fn) => {
      log.push('company-provider')
      return fn()
    },
    withDbUser: async (userId, fn) => {
      log.push(`db-user:${userId}`)
      scope = userId
      try {
        return await fn()
      } finally {
        scope = null
      }
    },
    memoryAnswer: async (userId, question) => {
      log.push(`memory:${userId}:${scope}:${question}`)
      return opts.memory ?? 'Answer: Not in memory.'
    },
    language: async () => opts.language ?? 'en',
    assertOutputScript,
    complete: async (input) => {
      log.push(`complete:${input.userId}:${scope}`)
      completions.push(input)
      return { choices: [{ message: { content: opts.reply ?? ' Morgen. ' } }] }
    },
  }
  return { deps, log, completions }
}

const ask = {
  askerId: 'ben',
  askerName: 'Ben Example',
  question: 'Wann geht das Angebot raus?',
  callTitle: 'Sync',
  people: ['Ann Example', 'Ben Example'],
  heard: '[00:30] Ann Example: Das Angebot geht morgen raus.',
}

describe('createLiveBrain', () => {
  it('an answer: the asker’s Memory, then one completion — both as the asker, on the company provider', async () => {
    const { deps, log, completions } = fakes({ memory: 'Answer: Offer to Müller planned for Friday.' })
    expect(await createLiveBrain(deps).answer(ask)).toBe('Morgen.')
    expect(log).toEqual(['company-provider', 'db-user:ben', 'memory:ben:ben:Wann geht das Angebot raus?', 'complete:ben:ben'])
    const c = completions[0]!
    expect(c).toMatchObject({ userId: 'ben', contentOrigin: 'memory', temperature: 0, task: 'calls.brain_answer' })
    expect(c.messages[0]).toEqual({ role: 'system', content: BRAIN_CALL_SYSTEM_PROMPT })
    expect(c.messages[1]!.content).toContain('Offer to Müller planned for Friday.')
    expect(c.messages[1]!.content).toContain('[00:30] Ann Example: Das Angebot geht morgen raus.')
  })

  it('a recap: the transcript only (no Memory), as whoever asked for it', async () => {
    const { deps, log, completions } = fakes({ reply: '- Decided: offer goes out tomorrow.' })
    const out = await createLiveBrain(deps).recap({ userId: 'ann', callTitle: 'Sync', people: ask.people, heard: ask.heard })
    expect(out).toBe('- Decided: offer goes out tomorrow.')
    expect(log).toEqual(['company-provider', 'db-user:ann', 'complete:ann:ann'])
    expect(completions[0]).toMatchObject({ userId: 'ann', contentOrigin: 'memory', task: 'calls.brain_recap' })
    expect(completions[0]!.messages[0]!.content).toContain(BRAIN_RECAP_SYSTEM_PROMPT)
    expect(completions[0]!.messages[0]!.content).toContain('Write the whole text in English only.')
  })

  it("a recap is written in the asker's language (wish d0a0c775)", async () => {
    const { deps, completions } = fakes({ reply: '- Entschieden: Angebot geht morgen raus.', language: 'de' })
    await createLiveBrain(deps).recap({ userId: 'ann', callTitle: 'Sync', people: ask.people, heard: ask.heard })
    expect(completions[0]!.messages[0]!.content).toContain('Write the whole text in German only.')
  })

  it('a recap with stray Chinese characters is refused loud, never returned (wish d0a0c775)', async () => {
    const { deps } = fakes({ reply: '- Decided: the offer 报价 goes out tomorrow.' })
    await expect(createLiveBrain(deps).recap({ userId: 'ann', callTitle: 'Sync', people: ask.people, heard: ask.heard })).rejects.toMatchObject({
      name: 'OutputScriptError',
      scripts: ['Han'],
    })
  })

  it('a recap’s topic line: one JSON sentence from the recap alone, as its writer, billed with the summary (owner 2026-12-21)', async () => {
    const { deps, log, completions } = fakes({ reply: '{"topic": " The offer and its launch date. "}' })
    const out = await createLiveBrain(deps).recapTopic({ userId: 'ann', callTitle: 'Sync', recap: '- Decided: offer goes out tomorrow.' })
    expect(out).toBe('The offer and its launch date.')
    expect(log).toEqual(['company-provider', 'db-user:ann', 'complete:ann:ann'])
    expect(completions[0]).toMatchObject({ userId: 'ann', contentOrigin: 'memory', task: 'calls.transcript_summary', responseFormat: 'json_object', temperature: 0 })
    expect(completions[0]!.messages[0]!.content).toContain(`at most ${MAX_RECAP_TOPIC_CHARS} characters`)
    expect(completions[0]!.messages[1]!.content).toContain('- Decided: offer goes out tomorrow.')
  })

  it('a topic line that is not the asked shape is tried again, then refused loud — never stored half', async () => {
    const { deps, completions } = fakes({ reply: '{"topics": ["offer"]}' })
    await expect(createLiveBrain(deps).recapTopic({ userId: 'ann', callTitle: 'Sync', recap: 'x' })).rejects.toThrow(/topic line .* couldn’t be used \(3 tries\)/)
    expect(completions).toHaveLength(3)
  })

  it('fails loud on a reply without text, with its cause (EmptyReplyError no_text)', async () => {
    const { deps } = fakes()
    deps.complete = async () => ({ choices: [] })
    await expect(createLiveBrain(deps).answer(ask)).rejects.toMatchObject({ name: 'EmptyReplyError', emptyCause: 'no_text' })
  })
})

describe('replyText: the stop reason decides (round 12-10, "the model gave no recap")', () => {
  it('a reply cut at the length limit is never a recap — empty or with partial text', () => {
    expect(() => replyText({ choices: [{ finish_reason: 'length', message: { content: null } }] })).toThrow(EmptyReplyError)
    try {
      replyText({ choices: [{ finish_reason: 'length', message: { content: 'What happened: the ca' } }] })
      expect.unreachable()
    } catch (err) {
      expect(err).toMatchObject({ emptyCause: 'output_limit' })
    }
  })

  it('a filtered reply and an empty one say so', () => {
    expect(() => replyText({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] })).toThrow(/content_filter/)
    expect(() => replyText({ choices: [{ finish_reason: 'stop', message: { content: '  ' } }] })).toThrow(/no_text/)
  })

  it('reads text content parts as well as a string', () => {
    expect(replyText({ choices: [{ finish_reason: 'stop', message: { content: ' Hi. ' } }] })).toBe('Hi.')
    expect(
      replyText({ choices: [{ finish_reason: 'stop', message: { content: [{ type: 'reasoning', text: 'x' }, { type: 'text', text: 'What happened' }] } }] }),
    ).toBe('What happened')
  })
})
