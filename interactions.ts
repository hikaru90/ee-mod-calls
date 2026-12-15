import { normalizeInteractionAddress, type InteractionReport, type InteractionsBackfill, type ModuleInteractions } from 'eigen-sdk/official'
import { guestIdentity, isLive } from './state'
import type { CallPerson, CallRecord, CallsDirectory, CallsStore } from './store'

/**
 * Calls reports to the core's interaction ledger (plan/phase-crm.md §3.1, C0; the contract is the SDK's
 * official/interactions.ts): a call that is over, with the people who really were in it, is one
 * interaction for each member of ours who took part. Metadata only — who, when, which member; never
 * the title, chat, transcript or recap.
 *
 * - **When:** once the call is over (ended, missed, declined). Its participant set is final then: a
 *   join or leave that arrives later changes nothing (state.ts joined/left ignore an over call).
 * - **Who took part:** the participants LiveKit saw join (joinedAt set) — members by their account
 *   address, guests by the address they were invited at; everyone's role is `guest`. Invited people who
 *   never joined are not in it. A member no longer in the directory (left the company) has no address
 *   and is left out, as an address that is no address.
 * - **Two people at least:** a call with fewer than two identifiable people in it (a caller left
 *   waiting, a guest alone in the room) is no interaction, nor one with no member of ours in it.
 * - **One report per member in it:** `sourceId` = `<call id>:<member id>`, `memberUserId` that member,
 *   `via` their account address, `exchangeId` the call id — as Email reports one row per mailbox copy
 *   of one Message-ID, so the ledger's totals count the call once and each member's count holds it.
 *   A member who keeps their calls out (interactions.set_my_participation) is skipped by the ledger.
 * - **occurredAt:** when the call began — the first person joining (a booked meeting's row is
 *   created when it is booked, a ringing call's when it starts ringing).
 * - **Direction is structure:** only company addresses in it (every one a member's account) →
 *   `internal`; else `outbound` — every call is set up from our side (a member or our agent starts or
 *   books it; a guest only ever joins by an invitation).
 * - **Nothing to withdraw:** a call is never deleted (deleting its transcript removes what was said,
 *   not that the call took place, and the ledger holds none of it), so Calls never withdraws.
 * - A call on another provider (Zoom, Teams, Meet …) has no room of ours, so no one is seen joining:
 *   it is not reported.
 */

/** Calls per backfill page (each may give several reports, one per member in it). */
export const CALLS_LEDGER_BATCH = 200

/** The ledger as Calls reports to it (interactionsOf(ctx) in the live wiring, bound to module `calls`). */
export type CallsLedger = Pick<ModuleInteractions, 'report'>

/** The source id of one member's interaction in one call. */
export const callInteractionSourceId = (callId: string, userId: string) => `${callId}:${userId}`

/** The ledger's reports of one call (none while it is live, or when it is no interaction); `people` by user id. */
export function callInteractions(rec: CallRecord, people: ReadonlyMap<string, CallPerson>): InteractionReport[] {
  const { call } = rec
  if (isLive(call.state)) return []
  const guestByIdentity = new Map(rec.guests.map((g) => [guestIdentity(g.id), g]))
  const company = new Set<string>()
  for (const p of people.values()) {
    const a = normalizeInteractionAddress(p.email)
    if (a !== null) company.add(a)
  }
  const addresses: string[] = []
  const members: Array<{ userId: string; address: string }> = []
  let began: Date | null = null
  for (const p of rec.participants) {
    if (p.joinedAt === null) continue
    if (began === null || p.joinedAt.getTime() < began.getTime()) began = p.joinedAt
    const guest = guestByIdentity.get(p.userId)
    const person = guest ? null : people.get(p.userId)
    const address = normalizeInteractionAddress(guest ? guest.email : (person?.email ?? ''))
    if (address === null) continue
    if (!addresses.includes(address)) addresses.push(address)
    if (!guest && !members.some((m) => m.userId === p.userId)) members.push({ userId: p.userId, address })
  }
  if (began === null || addresses.length < 2 || members.length === 0) return []
  const occurredAt: Date = began
  const direction = addresses.every((a) => company.has(a)) ? 'internal' : 'outbound'
  const participants = addresses.map((address) => ({ address, role: 'guest' as const }))
  return members.map((m): InteractionReport => ({
    sourceKind: 'call',
    sourceId: callInteractionSourceId(call.id, m.userId),
    occurredAt,
    direction,
    memberUserId: m.userId,
    via: m.address,
    exchangeId: call.id,
    participants,
  }))
}

export type CallsReporterDeps = {
  store: Pick<CallsStore, 'scanOver'>
  directory: Pick<CallsDirectory, 'listPeople'>
  ledger: CallsLedger
}

export type CallsReporter = {
  /** Reports a call that is over (nothing for a live one or one that is no interaction); how many reports went. */
  reportCall(rec: CallRecord): Promise<{ reported: number }>
  /** Every call that is over, once (`memberUserId` set: only that member's own reports); counts by kind. */
  backfill: InteractionsBackfill
}

export function callsReporter(deps: CallsReporterDeps): CallsReporter {
  const peopleById = async () => new Map((await deps.directory.listPeople()).map((p) => [p.id, p]))
  return {
    async reportCall(rec) {
      if (isLive(rec.call.state)) throw new Error(`calls: ${rec.call.id} is not over (${rec.call.state}); only a call that is over is reported`)
      const reports = callInteractions(rec, await peopleById())
      if (reports.length > 0) await deps.ledger.report(reports)
      return { reported: reports.length }
    },
    async backfill({ memberUserId }) {
      const people = await peopleById()
      let reported = 0
      for (let after: string | null = null; ; ) {
        const page = await deps.store.scanOver(after, CALLS_LEDGER_BATCH)
        const reports = page.flatMap((rec) => callInteractions(rec, people)).filter((r) => memberUserId === null || r.memberUserId === memberUserId)
        if (reports.length > 0) {
          await deps.ledger.report(reports, { backfill: true })
          reported += reports.length
        }
        if (page.length < CALLS_LEDGER_BATCH) break
        after = page.at(-1)!.call.id
      }
      return { call: reported }
    },
  }
}
