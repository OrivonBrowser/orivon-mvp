// How a question writes the endings of the names a resolver answers (".eth", ".alt"), and the one note that says a name's ending
// picks who answers it. Pure words: `code-grant-words.ts` draws a site's and an extension's question with them and
// `../integrations/install-prompt.ts` the install of a name resolver.

/** The key a resolver declares for every ending no other resolver serves. */
const EVERY_OTHER = '*'

/** Past this many endings a resolver's line counts the rest, so a declaration of many cannot push the rest of a question off the panel. */
const ENDINGS_LISTED = 6

/** Said once under the answerers of a code keyed by namespace: the grant is for the code, and the endings decide who answers a name. */
export const ENDINGS_NOTE = "A name's ending picks who answers it, and a name system added later answers its own endings."

/** Said instead of `ENDINGS_NOTE` under the answerers of a group whose calls only the first resolver of an ending answers: no other stands in for it when it is down. */
export const ALONE_ENDINGS_NOTE = "A name's ending picks who answers it, and only the first resolver of an ending answers, even when it is down."

/** `a`, `a and b`, `a, b and c`. */
function joinAnd (items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${String(items[items.length - 1])}`
}

/**
 * The endings a provider serves, as the person reads them: `.alt`, `.alt and .sol`, `every other ending` for the key `*`, and `every ending` for a
 * provider that declares none. The first few are named and the rest counted.
 */
export function endingsWords (endings: readonly string[] | undefined): string {
  const named = (endings ?? []).filter((ending) => ending !== EVERY_OTHER)
  const others = (endings ?? []).includes(EVERY_OTHER)
  if (named.length === 0 && !others) return 'every ending'
  const more = named.length - ENDINGS_LISTED
  return joinAnd([
    ...named.slice(0, ENDINGS_LISTED),
    ...(more > 0 ? [`${String(more)} more ${more === 1 ? 'ending' : 'endings'}`] : []),
    ...(others ? ['every other ending'] : [])
  ])
}
