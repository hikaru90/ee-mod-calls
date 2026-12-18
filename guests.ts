import type { Call, CallRecord, Guest } from './store'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Locale } from 'eigen-sdk/official'
import { CallsError } from './errors'
import { callsErrorMessages, type CallsErrorKey } from './error-messages'
import { isLive, WINDOW_EARLY_MS, WINDOW_GRACE_MS } from './state'

/**
 * Guests (Contribute proposal 844bab56): customers, authorities and partners
 * join a meeting from a personal link in the browser — no account, no
 * install. Each guest gets their own unguessable token (32 random bytes);
 * only its SHA-256 is stored. A link works for its one meeting and only
 * inside the meeting's window: from WINDOW_EARLY_MS before the start until
 * WINDOW_GRACE_MS after the scheduled end (decided: 15 min each side).
 */

export { guestIdentity } from './state'

/** An ad-hoc meeting ("now") without a chosen duration runs this long (decided 2026-11-18). */
export const DEFAULT_DURATION_MINUTES = 60
export const MIN_DURATION_MINUTES = 5
export const MAX_DURATION_MINUTES = 8 * 60
/** A start a little in the past still counts as "now" (a slow form, a clock a bit off). */
export const START_SLACK_MS = 5 * 60_000
export const MAX_DAYS_AHEAD = 365
export const MAX_GUESTS = 20
export const MAX_GUEST_NAME = 80
export const MAX_EXTERNAL_URL = 2000

export const hashGuestToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export function newGuestToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashGuestToken(token) }
}

export const guestJoinUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/join/${encodeURIComponent(token)}`

/** The meeting's slot from the form: now (or a time) and a duration in minutes. */
export function scheduleOf(input: { startsAt: Date | null; durationMinutes?: number | null }, now: Date): { start: Date; end: Date } {
  const minutes = input.durationMinutes ?? DEFAULT_DURATION_MINUTES
  if (!Number.isInteger(minutes) || minutes < MIN_DURATION_MINUTES || minutes > MAX_DURATION_MINUTES) {
    throw new CallsError('invalid', 'calls_err_duration_range', { min: MIN_DURATION_MINUTES, max: MAX_DURATION_MINUTES / 60 })
  }
  const start = input.startsAt ?? now
  if (Number.isNaN(start.getTime())) throw new CallsError('invalid', 'calls_err_start_not_time')
  if (start.getTime() < now.getTime() - START_SLACK_MS) throw new CallsError('invalid', 'calls_err_start_in_past')
  if (start.getTime() > now.getTime() + MAX_DAYS_AHEAD * 86_400_000) throw new CallsError('invalid', 'calls_err_days_ahead', { max: MAX_DAYS_AHEAD })
  return { start, end: new Date(start.getTime() + minutes * 60_000) }
}

/**
 * A guest invited into a call that rings (a 1:1/DM, a channel, an instant
 * call — no booked slot; wish 698d3cd3): their link works from the call's
 * start while it is live, at most this long — the call ending closes it first.
 */
export const AD_HOC_GUEST_LINK_MS = 12 * 60 * 60_000

/** The slot a guest is invited to: the booked one, or (a call that rings) from its start, AD_HOC_GUEST_LINK_MS long. */
export function guestSlot(call: Pick<Call, 'startedAt' | 'scheduledStart' | 'scheduledEnd'>): { start: Date; end: Date; onNow: boolean } {
  if (call.scheduledStart && call.scheduledEnd) return { start: call.scheduledStart, end: call.scheduledEnd, onNow: false }
  return { start: call.startedAt, end: new Date(call.startedAt.getTime() + AD_HOC_GUEST_LINK_MS), onNow: true }
}

/**
 * When a guest link works: from 15 min before the start to 15 min after the
 * scheduled end; for a call that rings, its guestSlot (and only while it is
 * live — guestLinkStatus).
 */
export function guestWindow(call: Pick<Call, 'startedAt' | 'scheduledStart' | 'scheduledEnd'>): { opensAt: Date; closesAt: Date } {
  if (!call.scheduledStart || !call.scheduledEnd) {
    const slot = guestSlot(call)
    return { opensAt: slot.start, closesAt: slot.end }
  }
  return {
    opensAt: new Date(call.scheduledStart.getTime() - WINDOW_EARLY_MS),
    closesAt: new Date(call.scheduledEnd.getTime() + WINDOW_GRACE_MS),
  }
}

export type GuestLinkStatus = 'ok' | 'too_early' | 'expired' | 'over' | 'revoked'

export function guestLinkStatus(rec: CallRecord, guest: Guest, now: Date): GuestLinkStatus {
  if (guest.revokedAt) return 'revoked'
  const { opensAt, closesAt } = guestWindow(rec.call)
  const t = now.getTime()
  if (t >= closesAt.getTime()) return 'expired'
  if (!isLive(rec.call.state)) return 'over'
  if (t < opensAt.getTime()) return 'too_early'
  return 'ok'
}

const email = z.string().trim().toLowerCase().pipe(z.email())

export function parseGuestEmails(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new CallsError('invalid', 'calls_err_guests_list')
  const bad: string[] = []
  const out: string[] = []
  for (const r of raw) {
    const parsed = email.safeParse(r)
    if (!parsed.success) bad.push(typeof r === 'string' ? r.trim() : String(r))
    else if (!out.includes(parsed.data)) out.push(parsed.data)
  }
  if (bad.length > 0) throw new CallsError('invalid', 'calls_err_not_email', { emails: bad.join(', ') })
  if (out.length > MAX_GUESTS) throw new CallsError('invalid', 'calls_err_too_many_guests', { max: MAX_GUESTS })
  return out
}

export function parseExternalUrl(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new CallsError('invalid', 'calls_err_external_full_url')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new CallsError('invalid', 'calls_err_external_https')
  if (value.length > MAX_EXTERNAL_URL) throw new CallsError('invalid', 'calls_err_external_url_too_long', { max: MAX_EXTERNAL_URL })
  return value
}

export function parseGuestName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name) throw new CallsError('invalid', 'calls_err_enter_name')
  if (name.length > MAX_GUEST_NAME) throw new CallsError('invalid', 'calls_err_name_too_long', { max: MAX_GUEST_NAME })
  return name
}

/** The host's IANA time zone (the invitation shows times in it). */
export function parseTimeZone(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) throw new CallsError('invalid', 'calls_err_time_zone')
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: raw })
  } catch {
    throw new CallsError('invalid', 'calls_err_unknown_time_zone', { zone: raw })
  }
  return raw
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export type InvitationInput = {
  companyName: string | null
  hostName: string
  title: string
  start: Date
  end: Date
  timeZone: string
  /** The personal guest link, or the other provider's link. */
  url: string
  external: boolean
  /** A call that is on right now (no booked slot): the email says so instead of a time. */
  onNow?: boolean
  /** The meeting moved (calls.reschedule): the mail says so, with the new time and the new link. */
  rescheduled?: boolean
}

/** Date and time words of each language (the mail names the host's zone). */
const DATE_LOCALE: Record<Locale, string> = { en: 'en-GB', de: 'de-DE' }

function slotWords(locale: Locale, timeZone: string, start: Date, end: Date): string {
  const day = new Intl.DateTimeFormat(DATE_LOCALE[locale], { timeZone, dateStyle: 'full' }).format(start)
  const time = new Intl.DateTimeFormat(DATE_LOCALE[locale], { timeZone, hour: '2-digit', minute: '2-digit' })
  return `${day}, ${time.format(start)}–${time.format(end)} (${timeZone})`
}

/**
 * The invitation a guest receives (plain words; times in the host's zone, named). A guest has no
 * account, so it reads in the company's language (`locale`, companyLocale()).
 */
export function invitationEmail(i: InvitationInput, locale: Locale): { subject: string; text: string; html: string } {
  const t = (key: CallsErrorKey, params?: Record<string, string>) => callsErrorMessages.t(key, locale, params)
  const when = i.onNow ? t('calls_mail_on_now') : slotWords(locale, i.timeZone, i.start, i.end)
  const from = i.companyName ? `${i.hostName} (${i.companyName})` : i.hostName
  const how = i.external
    ? t('calls_mail_how_external')
    : i.onNow
      ? t('calls_mail_how_on_now')
      : t('calls_mail_how_window')
  const subject = i.rescheduled
    ? t('calls_mail_moved_subject', { title: i.title, host: i.hostName })
    : t('calls_mail_invite_subject', { title: i.title, host: i.hostName })
  const intro = i.rescheduled ? t('calls_mail_moved_intro', { from }) : t('calls_mail_invite_intro', { from })
  // A moved meeting comes with a new personal link: the one in the earlier invitation no longer works.
  const relink = i.rescheduled && !i.external ? t('calls_mail_relink') : null
  const text = `${intro}\n\n${i.title}\n${when}\n\n${how}\n${i.url}\n${relink ? `\n${relink}\n` : ''}`
  const html =
    `<p>${escapeHtml(intro)}</p>` +
    `<p><strong>${escapeHtml(i.title)}</strong><br>${escapeHtml(when)}</p>` +
    `<p>${escapeHtml(how)}</p>` +
    `<p><a href="${escapeHtml(i.url)}">${escapeHtml(t('calls_mail_join'))}</a></p>` +
    `<p style="color:#666;font-size:12px">${escapeHtml(i.url)}</p>` +
    (relink ? `<p>${escapeHtml(relink)}</p>` : '')
  return { subject, text, html }
}

/** A planned meeting its organiser called off (calls.cancel): what each guest receives, in the company's language. */
export function cancellationEmail(
  i: {
    companyName: string | null
    hostName: string
    title: string
    start: Date
    end: Date
    timeZone: string
  },
  locale: Locale,
): { subject: string; text: string; html: string } {
  const t = (key: CallsErrorKey, params?: Record<string, string>) => callsErrorMessages.t(key, locale, params)
  const when = slotWords(locale, i.timeZone, i.start, i.end)
  const from = i.companyName ? `${i.hostName} (${i.companyName})` : i.hostName
  const subject = t('calls_mail_cancel_subject', { title: i.title, host: i.hostName })
  const intro = t('calls_mail_cancel_intro', { from })
  const dead = t('calls_mail_cancel_link')
  const text = `${intro}\n\n${i.title}\n${when}\n\n${dead}\n`
  const html =
    `<p>${escapeHtml(intro)}</p>` +
    `<p><strong>${escapeHtml(i.title)}</strong><br>${escapeHtml(when)}</p>` +
    `<p>${escapeHtml(dead)}</p>`
  return { subject, text, html }
}
