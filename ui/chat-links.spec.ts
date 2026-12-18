import { describe, expect, it } from 'vitest'
import { chatParts } from './chat-links'

describe('chat links (wish 75913eac)', () => {
  it('a line without an address is one text part', () => {
    expect(chatParts('hello there')).toEqual([{ text: 'hello there' }])
  })

  it('http(s) and www addresses become links; the rest stays text', () => {
    expect(chatParts('see https://example.com/a?b=1 now')).toEqual([
      { text: 'see ' },
      { text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { text: ' now' },
    ])
    expect(chatParts('www.example.com')).toEqual([{ text: 'www.example.com', href: 'https://www.example.com' }])
  })

  it('sentence punctuation and an unopened bracket after an address are not part of it', () => {
    expect(chatParts('Look: https://x.test/page.')).toEqual([
      { text: 'Look: ' },
      { text: 'https://x.test/page', href: 'https://x.test/page' },
      { text: '.' },
    ])
    expect(chatParts('(see https://x.test/a)')).toEqual([
      { text: '(see ' },
      { text: 'https://x.test/a', href: 'https://x.test/a' },
      { text: ')' },
    ])
    expect(chatParts('https://en.wikipedia.org/wiki/Foo_(bar)')[0]).toEqual({
      text: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
    })
  })

  it('never links another scheme', () => {
    expect(chatParts('javascript:alert(1)')).toEqual([{ text: 'javascript:alert(1)' }])
  })
})
