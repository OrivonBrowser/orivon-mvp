// A cheap tripwire for the one thing an integration must not hand back: the exact text of an id the browser handed it for a site (`IntegrationCallContext.siteId`). The answer of an integration reaches its
// asker, which may be the site, so an answer that holds the id in a text, a name of a field or the bytes read as text is refused, and the integration is struck. It looks only for the exact text: an id that
// was changed on its way out is not found, and nothing here claims to find it. Plain TypeScript.

/** The most values one answer is walked through, and how deep: an answer past either is read no further, so a hostile shape costs the browser a bounded walk. */
const MAX_VALUES = 200_000
const MAX_DEPTH = 64

const decoder = new TextDecoder('utf-8', { fatal: false })

/** Whether `value` holds `text` exactly in any text it holds, any name of a field or any bytes read as text. */
export function holdsText (value: unknown, text: string): boolean {
  let walked = 0
  const seen = new Set<object>()
  const walk = (each: unknown, depth: number): boolean => {
    if (++walked > MAX_VALUES || depth > MAX_DEPTH) return false
    if (typeof each === 'string') return each.includes(text)
    if (typeof each !== 'object' || each === null) return false
    if (seen.has(each)) return false
    seen.add(each)
    if (ArrayBuffer.isView(each)) return decoder.decode(new Uint8Array(each.buffer, each.byteOffset, each.byteLength)).includes(text)
    if (each instanceof ArrayBuffer) return decoder.decode(new Uint8Array(each)).includes(text)
    if (Array.isArray(each)) return each.some((item) => walk(item, depth + 1))
    return Object.entries(each).some(([name, item]) => name.includes(text) || walk(item, depth + 1))
  }
  return walk(value, 0)
}
