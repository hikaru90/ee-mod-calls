import type { TranscriptChunk } from '../../../service'
import { error } from '@sveltejs/kit'
import { readerLocale, speechOf, type ModuleSpeech, type ReaderRequestEvent } from 'eigen-sdk/official'
import { callsErrorMessages } from '../../../error-messages'
import { callsContext } from '../../../context'
import { MAX_CHUNK_BYTES } from '../../../transcript'

/** The core's audio upload rules (speechOf(ctx)); a spec gives its own. */
export const _chunkDeps: { speech: () => ModuleSpeech } = { speech: () => speechOf(callsContext()) }

/** The header carrying how long the chunk lasts, in whole milliseconds (the server times the segment by it). */
export const CHUNK_DURATION_HEADER = 'x-chunk-duration-ms'
/** Optional: how long ago the recording ended, in whole ms by the browser's clock (a chunk sent again after a failure). */
export const CHUNK_AGE_HEADER = 'x-chunk-age-ms'

/**
 * One transcript chunk from the request (call transcripts): the raw audio
 * body (its MIME type as content-type — exempt from SvelteKit's CSRF origin
 * check, like dictation) and its duration header. A missing or malformed
 * part is a 400 here; the service checks the rest (size, duration range).
 * The bytes stay in memory for the one transcription and are never stored.
 */
export async function readTranscriptChunk(event: ReaderRequestEvent): Promise<TranscriptChunk> {
  const { request } = event
  const refuse = async (key: Parameters<typeof callsErrorMessages.t>[0], params: Record<string, string>): Promise<never> =>
    error(400, callsErrorMessages.t(key, await readerLocale(event), params))
  const raw = request.headers.get(CHUNK_DURATION_HEADER)?.trim() ?? ''
  if (!/^\d{1,9}$/.test(raw)) return refuse('calls_err_chunk_duration_header', { header: CHUNK_DURATION_HEADER })
  const rawAge = request.headers.get(CHUNK_AGE_HEADER)?.trim()
  if (rawAge !== undefined && !/^\d{1,9}$/.test(rawAge)) return refuse('calls_err_chunk_age_header', { header: CHUNK_AGE_HEADER })
  const speech = _chunkDeps.speech()
  const audio = await speech.readAudioUpload(request, MAX_CHUNK_BYTES)
  const format = speech.formatFromMime(audio.mimeType)
  if (!format) return refuse('calls_err_audio_type', { type: audio.mimeType || '?' })
  return { bytes: audio.bytes, format, durationMs: Number(raw), ...(rawAge !== undefined ? { ageMs: Number(rawAge) } : {}) }
}
