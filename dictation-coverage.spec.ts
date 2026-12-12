import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Voice input on every free-text field (plan/shared-memory-voice-agent-tools.md §2), held by
 * the source. Moved here from the core's src/lib/voice/dictation-coverage.spec.ts (this module's part;
 * the UI kit's Input/Textarea/VoiceDictation are covered in the core). The shared Input and Textarea carry dictation themselves (their own component
 * spec); this guard is for fields written as raw `<textarea>` / text `<input>` elements: a
 * component that has one must render the dictation control (`DictationField` around the
 * field, or `VoiceDictation` in its composer row) or be named below with the reason it has
 * none. A structural check of the markup (tag names and the static `type` attribute), not a
 * reading of what a field means.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = here

/** Components with raw free-text fields and no dictation, each with why. */
const NO_DICTATION: Record<string, string> = {
  'ui/agenda-field.svelte': 'agenda rows: a short item title and its minutes, edited row by row; the call notes (shared Textarea) take dictation',
}

function svelteFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === 'vendor' || name === 'dist' || name === '.core') continue
      out.push(...svelteFiles(full))
    } else if (name.endsWith('.svelte') && !name.includes('test-harness')) {
      out.push(full)
    }
  }
  return out
}

/** Blank out <script>/<style> bodies and comments so only markup is read. */
function markupOnly(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (_m, open, _n, body, close) => open + body.replace(/[^\n]/g, ' ') + close)
}

/** The attribute text of the tag opening at `start` (quotes and `{…}` skipped for the `>`). */
function tagText(markup: string, start: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = start + 1; i < markup.length; i++) {
    const c = markup[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (depth === 0 && (c === '"' || c === "'")) quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return markup.slice(start, i + 1)
  }
  throw new Error(`dictation-coverage: unterminated tag at offset ${start}`)
}

/** Raw elements a person types free text into: textareas, and inputs typed text (or untyped). */
export function freeTextFields(source: string): string[] {
  const markup = markupOnly(source)
  const found: string[] = []
  for (const m of markup.matchAll(/<(textarea|input)\b/g)) {
    const tag = tagText(markup, m.index)
    if (/\breadonly\b/.test(tag) && !/\breadonly=\{/.test(tag)) continue
    if (m[1] === 'textarea') {
      found.push(tag)
      continue
    }
    if (/\{\.\.\.[^}]*\}/.test(tag) && !/\btype=/.test(tag)) continue // spread: typed by its caller
    const type = /\btype=(?:"([^"]*)"|'([^']*)'|\{)/.exec(tag)
    if (!type) found.push(tag)
    else if (type[0].endsWith('{')) found.push(tag) // decided at run time: it can be text
    else if ((type[1] ?? type[2]) === 'text') found.push(tag)
  }
  return found
}

function rendersDictation(source: string): boolean {
  const markup = markupOnly(source)
  return /<(?:VoiceDictation|DictationField)\b/.test(markup)
}

describe('dictation coverage of raw free-text fields', () => {
  const files = svelteFiles(repo).map((f) => path.relative(repo, f).split(path.sep).join('/'))
  const withFields = files.filter((f) => freeTextFields(readFileSync(path.join(repo, f), 'utf-8')).length > 0)

  it('finds the raw fields it guards (the scan reads markup)', () => {
    expect(freeTextFields('<textarea bind:value></textarea><input type="email" /><input bind:value={x} /><input type="checkbox" />')).toHaveLength(2)
    expect(freeTextFields('<script>const t = "<textarea>"</script><input type={kind} />')).toHaveLength(1)
    expect(freeTextFields('<textarea readonly>key</textarea>')).toHaveLength(0)
    expect(withFields).toEqual(expect.arrayContaining(['ui/call-chat-panel.svelte', 'ui/agenda-field.svelte']))
  })

  it('every component with a raw free-text field renders dictation or says why not', () => {
    const missing = withFields.filter(
      (f) => !(f in NO_DICTATION) && !rendersDictation(readFileSync(path.join(repo, f), 'utf-8')),
    )
    expect(missing).toEqual([])
  })

  it('every exemption is still real: the file exists, has raw free-text fields and no dictation', () => {
    const stale = Object.keys(NO_DICTATION).filter(
      (f) => !withFields.includes(f) || rendersDictation(readFileSync(path.join(repo, f), 'utf-8')),
    )
    expect(stale).toEqual([])
  })
})
