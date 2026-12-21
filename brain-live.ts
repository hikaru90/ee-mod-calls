import { brainAnswersOf, companyOf, EmptyReplyError, parseLlmJsonPayload, type OfficialModuleContext } from 'eigen-sdk/official'
import { z } from 'zod'
import { brainAnswerMessages, brainRecapMessages, MAX_RECAP_TOPIC_CHARS, recapTodoMessages, recapTopicMessages, type CallBrain } from './brain'
import { MAX_RECAP_TODO_CHARS, MAX_RECAP_TODOS } from './recap-todos'

/**
 * The live Company Brain (./brain.ts): the assistant's server-side answer
 * path, reused — not a second agent. An answer is
 *
 *   1. the asker's own knowledge: composeAnswer (the assistant's Memory
 *      question path, `answer_question`) for the question, which says "not in
 *      memory" rather than guess;
 *   2. one gateway completion with the Brain's standing instructions, the
 *      transcript it heard, that memory answer and the question.
 *
 * Both run inside the asker's row-level-security session (withDbUser: only
 * what THEY may read) on the company's AI provider (onCompanyProvider: a
 * member needs no provider of their own); usage and cost are attributed to
 * the asker (the gateway's userId). The text is declared Memory
 * (contentOrigin 'memory'): never written to the server log or the AI usage
 * log. No tools: the Brain cannot post, write, ring or act — it only answers.
 *
 * A recap is step 2 alone, from the transcript, as whoever asked for it.
 */

type ChatMessage = { role: 'system' | 'user'; content: string }

export type LiveBrainDeps = {
  onCompanyProvider: <T>(fn: () => Promise<T>) => Promise<T>
  withDbUser: <T>(userId: string, fn: () => Promise<T>) => Promise<T>
  /** The asker's Memory answer to the question (composeAnswer), as text. */
  memoryAnswer: (userId: string, question: string) => Promise<string>
  /** The language a person reads generated text in (user_preference.preferred_language). */
  language: (userId: string) => Promise<string>
  /** The gateway's chat completion (llmChatCompletion). */
  complete: (input: { userId: string; messages: ChatMessage[]; temperature: number; task: string; contentOrigin: 'memory'; responseFormat?: 'json_object' }) => Promise<unknown>
  /** Refuses a text in a script the language is not written in (the gateway's output-language rule). */
  assertOutputScript: (text: string, opts: { language: string; what: string; source?: string }) => string
}

type Choice = { finish_reason?: unknown; message?: { content?: unknown } }

/** The reply's text: a string, or OpenAI-style content parts (`{ type: 'text', text }`) joined. */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => ((part as { type?: unknown })?.type === 'text' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
    .join('')
}

/**
 * The model's text, judged by its structured stop reason (finish_reason), never by the text.
 * Round 12-10 ("the Company Brain's model gave no recap"): a long call's transcript made a
 * reasoning model spend the whole completion budget before writing, so the gateway handed back
 * finish_reason "length" with no content (llm-client returns a reply that used our whole budget
 * as is). A reply stopped on its length limit is incomplete even when it has some text — it is
 * never stored as a recap. Every empty or cut reply is an EmptyReplyError with its cause, which
 * the route turns into a plain sentence (emptyReplyReport).
 */
export function replyText(response: unknown): string {
  const choices = (response as { choices?: unknown } | null)?.choices
  const choice = (Array.isArray(choices) ? choices[0] : undefined) as Choice | undefined
  const finish = choice?.finish_reason
  if (finish === 'length') throw new EmptyReplyError('output_limit')
  if (finish === 'content_filter') throw new EmptyReplyError('content_filter')
  const text = contentText(choice?.message?.content).trim()
  if (text === '') throw new EmptyReplyError('no_text')
  return text
}

export function createLiveBrain(d: LiveBrainDeps): CallBrain {
  const asUser = <T>(userId: string, fn: () => Promise<T>) => d.onCompanyProvider(() => d.withDbUser(userId, fn))
  return {
    answer: (input) =>
      asUser(input.askerId, async () => {
        const memory = await d.memoryAnswer(input.askerId, input.question)
        const response = await d.complete({
          userId: input.askerId,
          messages: brainAnswerMessages({ ...input, memory }),
          temperature: 0,
          task: 'calls.brain_answer',
          contentOrigin: 'memory',
        })
        return replyText(response)
      }),
    recap: (input) =>
      asUser(input.userId, async () => {
        const language = await d.language(input.userId)
        const response = await d.complete({
          userId: input.userId,
          messages: brainRecapMessages(input, language),
          temperature: 0,
          task: input.whole ? 'calls.transcript_summary' : 'calls.brain_recap',
          contentOrigin: 'memory',
        })
        // A letter in a script the language is not written in (and the call did not contain) is refused, never stored.
        return d.assertOutputScript(replyText(response), {
          language,
          what: input.whole ? 'call summary' : 'call recap',
          source: [input.callTitle, ...input.people, input.heard].join('\n'),
        })
      }),
    recapTodos: (input) =>
      asUser(input.userId, async () => {
        const language = await d.language(input.userId)
        // Billed under the summary's task: reading its to-dos is part of the call's summary.
        for (let attempt = 1; attempt <= RECAP_TODO_ATTEMPTS; attempt++) {
          const response = await d.complete({
            userId: input.userId,
            messages: recapTodoMessages(input, MAX_RECAP_TODOS, MAX_RECAP_TODO_CHARS),
            temperature: 0,
            task: 'calls.transcript_summary',
            contentOrigin: 'memory',
            responseFormat: 'json_object',
          })
          let todos: string[]
          try {
            todos = recapTodosReply.parse(parseLlmJsonPayload(replyText(response))).todos
          } catch (err) {
            if (err instanceof EmptyReplyError) throw err
            // The kind of failure only: the message may quote the recap.
            console.warn('[calls] a recap’s to-do list could not be used', { attempt, reason: err instanceof Error ? err.name : 'unknown' })
            continue
          }
          d.assertOutputScript(todos.join('\n'), { language, what: 'call to-do list', source: [input.callTitle, input.recap].join('\n') })
          return todos
        }
        throw new Error(`The AI’s to-do list for a call summary couldn’t be used (${RECAP_TODO_ATTEMPTS} tries).`)
      }),
    recapTopic: (input) =>
      asUser(input.userId, async () => {
        const language = await d.language(input.userId)
        // Billed under the summary's task: the topic line is part of writing the call's summary.
        for (let attempt = 1; attempt <= RECAP_TODO_ATTEMPTS; attempt++) {
          const response = await d.complete({
            userId: input.userId,
            messages: recapTopicMessages(input, MAX_RECAP_TOPIC_CHARS),
            temperature: 0,
            task: 'calls.transcript_summary',
            contentOrigin: 'memory',
            responseFormat: 'json_object',
          })
          let topic: string
          try {
            topic = recapTopicReply.parse(parseLlmJsonPayload(replyText(response))).topic
          } catch (err) {
            if (err instanceof EmptyReplyError) throw err
            // The kind of failure only: the message may quote the recap.
            console.warn('[calls] a recap’s topic line could not be used', { attempt, reason: err instanceof Error ? err.name : 'unknown' })
            continue
          }
          return d.assertOutputScript(topic, { language, what: 'call topic line', source: [input.callTitle, input.recap].join('\n') })
        }
        throw new Error(`The AI’s topic line for a call summary couldn’t be used (${RECAP_TODO_ATTEMPTS} tries).`)
      }),
  }
}

const RECAP_TODO_ATTEMPTS = 3
const recapTodosReply = z
  .object({ todos: z.array(z.string().trim().min(1).max(MAX_RECAP_TODO_CHARS)).max(MAX_RECAP_TODOS) })
  .strict()
const recapTopicReply = z.object({ topic: z.string().trim().min(1).max(MAX_RECAP_TOPIC_CHARS) }).strict()

/**
 * Production wiring, all through the SDK context: the company's provider and the gateway's completion
 * (ctx.llm), the asker's row-level scope (ctx.people.asPerson), their Memory answer
 * (brainAnswersOf(ctx), the assistant's composeAnswer) and the language they read
 * (companyOf(ctx).outputLanguage).
 */
export function liveBrain(ctx: OfficialModuleContext): CallBrain {
  return createLiveBrain({
    onCompanyProvider: (fn) => ctx.llm.onCompanyProvider(fn),
    withDbUser: (userId, fn) => ctx.people.asPerson(userId, fn),
    memoryAnswer: (userId, question) => brainAnswersOf(ctx).memoryAnswer(userId, question),
    language: (userId) => companyOf(ctx).outputLanguage(userId),
    complete: (input) => ctx.llm.chat(input),
    assertOutputScript: (text, opts) => ctx.llm.assertOutputScript(text, opts),
  })
}
