import type { CallDto } from './published/wire'
import { callPath } from './published/call-tab'
import { inTheRoom } from './published/waiting'

/**
 * Wish bfee466e: a call ringing for someone, on their devices outside the app —
 * an OS notification that says plainly it is an eigenEnterprise call, who calls,
 * and has a Join button (it opens the call, which answers it). One notification
 * per call (tag), closed on every device when the call stops ringing for them.
 */

export type RingLocale = 'en' | 'de'

export const ringTag = (callId: string) => `call-${callId}`

const TEXT = {
  en: {
    title: (caller: string) => `${caller} · eigenEnterprise call`,
    dm: 'Calling you now',
    channel: (title: string) => `Call in ${title}`,
    join: 'Join',
  },
  de: {
    title: (caller: string) => `${caller} · eigenEnterprise-Anruf`,
    dm: 'Ruft dich gerade an',
    channel: (title: string) => `Anruf in ${title}`,
    join: 'Beitreten',
  },
} as const

export function ringNotification(call: CallDto, locale: RingLocale) {
  const t = TEXT[locale]
  const url = callPath(call.id)
  return {
    title: t.title(call.startedByName),
    body: call.contextKind === 'dm' ? t.dm : call.contextKind === 'channel' ? t.channel(call.title) : call.title,
    url,
    tag: ringTag(call.id),
    actions: [{ action: 'join', title: t.join, url }],
    requireInteraction: true,
  }
}

/** Wish round 12-10: one "they are waiting for you" notification per call (its own tag, never sticky). */
export const waitingTag = (callId: string) => `call-waiting-${callId}`

const WAITING = {
  en: { title: (title: string) => `${title} · eigenEnterprise call`, body: (who: string) => `Already in the call: ${who}`, join: 'Join' },
  de: { title: (title: string) => `${title} · eigenEnterprise-Anruf`, body: (who: string) => `Schon im Call: ${who}`, join: 'Beitreten' },
} as const

export function waitingNotification(call: CallDto, me: string, locale: RingLocale) {
  const t = WAITING[locale]
  const url = callPath(call.id)
  return {
    title: t.title(call.title),
    body: t.body(inTheRoom(call, me)),
    url,
    tag: waitingTag(call.id),
    actions: [{ action: 'join', title: t.join, url }],
  }
}
