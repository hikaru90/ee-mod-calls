import type { ModulePrivacyView } from 'eigen-sdk/official'

/**
 * The people "New meeting" offers, as privacy mode shows them to this viewer: hidden people left out,
 * no one's email (null) and so no address as a name. Off: name, else email, as before.
 */
export function callPeople(
  members: readonly { id: string; name: string; email: string; image: string | null }[],
  privacy: Pick<ModulePrivacyView, 'presentPeople' | 'displayName'>,
): { id: string; name: string; email: string | null; image: string | null }[] {
  return privacy.presentPeople(members).map((m) => ({
    id: m.id,
    name: m.name.trim() || (m.email ?? privacy.displayName(m)),
    email: m.email,
    image: m.image,
  }))
}
