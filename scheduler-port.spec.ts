import { describe, expect, it } from 'vitest'
import { transcriptLines } from './scheduler-port'

describe('calls.scheduler transcript lines (what Calendar shows under an event’s call)', () => {
  it('merges what was said and the chat by time; an image-only chat line is flagged', () => {
    const lines = transcriptLines({
      segments: [
        { seq: 1, speakerId: 'ann', speakerKind: 'member', speakerName: 'Ann', startedAt: '2026-12-01T10:00:05Z', endedAt: '2026-12-01T10:00:09Z', text: 'Hallo' },
        { seq: 2, speakerId: 'ben', speakerKind: 'member', speakerName: 'Ben', startedAt: '2026-12-01T10:01:00Z', endedAt: '2026-12-01T10:01:04Z', text: 'Hi' },
      ],
      chat: [
        { seq: 1, authorId: 'ben', authorKind: 'member', authorName: 'Ben', body: 'the link', image: null, createdAt: '2026-12-01T10:00:30Z' },
        { seq: 2, authorId: 'ann', authorKind: 'member', authorName: 'Ann', body: '', image: { width: 10, height: 10 } as never, createdAt: '2026-12-01T10:02:00Z' },
      ],
    })
    expect(lines).toEqual([
      { kind: 'speech', at: '2026-12-01T10:00:05Z', speakerName: 'Ann', text: 'Hallo', image: false },
      { kind: 'chat', at: '2026-12-01T10:00:30Z', speakerName: 'Ben', text: 'the link', image: false },
      { kind: 'speech', at: '2026-12-01T10:01:00Z', speakerName: 'Ben', text: 'Hi', image: false },
      { kind: 'chat', at: '2026-12-01T10:02:00Z', speakerName: 'Ann', text: '', image: true },
    ])
  })
})
