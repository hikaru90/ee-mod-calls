import type { OfficialModuleManifestFull } from 'eigen-sdk/official'

export const CALLS_MODULE_ID = 'calls'

/** The writes that wait on the company's approval mode (APPROVAL_REQUIRED_TOOLS): ringing, inviting, removing, the Brain. */
export const CALLS_WRITE_TOOLS = [
  'calls.start',
  'calls.schedule',
  'calls.invite_guests',
  'calls.invite_members',
  'calls.remove_guest',
  'calls.brain_set',
  'calls.transcription_set',
  'calls.transcript_delete',
  'calls.brain_share_answer',
  'calls.cancel',
  'calls.reschedule',
] as const

export const CALLS_TOOL_NAMES = [
  'calls.list',
  'calls.mark_missed_seen',
  'calls.start',
  'calls.end',
  'calls.schedule',
  'calls.invite_guests',
  'calls.invite_members',
  'calls.mute',
  'calls.settings_get',
  'calls.settings_set',
  'calls.cancel',
  'calls.reschedule',
  'calls.remove_guest',
  'calls.brain_set',
  'calls.transcription_set',
  'calls.transcript_read',
  'calls.transcript_delete',
  'calls.brain_share_answer',
  'calls.brain_recap',
  'calls.transcript_summary',
  'calls.recap_get',
  'calls.recap_todos',
  'calls.recap_todos_take',
  'calls.agenda_read',
  'calls.agenda_set',
  'calls.agenda_next',
  'calls.agenda_tick',
  'calls.chat_post',
  'calls.chat_post_image',
  'calls.chat_image',
  'calls.chat_read',
] as const

/**
 * Calls: video calls for direct messages, channels and meetings
 * (plan/video-calls.md). A system module (self-seeded active); every call,
 * 1:1 and group, goes through the company's LiveKit server. People join the
 * media; the agent lists, starts (rings — approval-gated), books meetings with
 * guests, and as a person their Brain switch, shares and recap, and the
 * call's chat (write, read) — and never gets a media token.
 */
export const callsManifest: OfficialModuleManifestFull = {
  id: CALLS_MODULE_ID,
  name: 'Calls',
  version: '0.1.0',
  description:
    'Video calls for direct messages, channels and meetings, on the company’s own LiveKit server.',
  // DM and channel calls ring the people of a Messages conversation (Messages' ports
  // messages.call-contexts and messages.call-log).
  requires: ['messages'],
  tools: [...CALLS_TOOL_NAMES],
  // Ringing, inviting, removing a guest and the Brain wait on the company's approval mode.
  approvalGated: [...CALLS_WRITE_TOOLS],
  permissions: { roles: ['admin', 'agent'] },
}
