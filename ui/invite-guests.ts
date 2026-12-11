import type { CallDto } from '../published/wire'

/**
 * Whether "Invite people from outside" shows in a call (wish 698d3cd3: it is
 * always there in a call of our own). A booked meeting: its host invites. A
 * call that rings (1:1/DM, channel, instant call): anyone in it. Never on a
 * call that takes place on another service, and only while the call is live —
 * the same rules as the service (CallsService.inviteGuests).
 */
export function canInviteGuests(
  call: Pick<CallDto, 'state' | 'startedBy' | 'scheduledEnd' | 'externalUrl' | 'participants'>,
  me: string,
): boolean {
  if (call.externalUrl) return false
  if (call.state !== 'scheduled' && call.state !== 'ringing' && call.state !== 'active') return false
  if (call.scheduledEnd !== null) return call.startedBy === me
  return call.participants.some((p) => p.userId === me && p.response === 'accepted')
}
