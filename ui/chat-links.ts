/**
 * Wish 75913eac: web addresses in a call's chat line are links. Pure text structure (where an
 * address starts and ends), no meaning: `http(s)://…` and `www.…` up to the next space, without
 * trailing sentence punctuation or a closing bracket the address did not open.
 */
export type ChatPart = { text: string; href?: string }

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi
const TRAILING = /[.,;:!?'"]+$/

function trimAddress(raw: string): string {
  let out = raw.replace(TRAILING, '')
  // A ")" or "]" the address did not open belongs to the sentence ("(see https://x.test)").
  for (const [open, close] of [['(', ')'], ['[', ']']] as const) {
    while (out.endsWith(close) && out.split(open).length < out.split(close).length) out = out.slice(0, -1).replace(TRAILING, '')
  }
  return out
}

export function chatParts(body: string): ChatPart[] {
  const parts: ChatPart[] = []
  let at = 0
  for (const match of body.matchAll(ADDRESS)) {
    const start = match.index
    const address = trimAddress(match[0])
    if (address.length < match[0].length && address.replace(/^(https?:\/\/|www\.)/i, '') === '') continue
    if (start > at) parts.push({ text: body.slice(at, start) })
    const href = /^www\./i.test(address) ? `https://${address}` : address
    parts.push({ text: address, href })
    at = start + address.length
  }
  if (at < body.length) parts.push({ text: body.slice(at) })
  return parts
}
