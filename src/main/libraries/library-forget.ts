// What deleting a site does to the list of shared copies, worked out before anything is written: which entries lose the site, which copies have no
// site left, and whether an entry that carried keys this build does not know goes with them.
import type { KeptLayout } from '../integrations/kept-list.js'
import { MAX_USED_BY, hasUnknownKeys, readableKept, withoutSite } from './library-index.js'
import type { LibraryRecord } from './library-store.js'

export interface ForgetPlan {
  readonly records: ReadonlyMap<string, LibraryRecord>
  readonly layout: KeptLayout
  /** The copies that no entry names a site for any more. */
  readonly gone: ReadonlySet<string>
  /** Whether an entry that goes holds keys this build does not know, which may have named a copy: what they name must be written down before they are dropped. */
  readonly lost: boolean
}

/**
 * The index without `origin`, or undefined when no entry names it. Whether a copy has a user left is judged over every entry that names its hash, the readable
 * repeats and what lies past the copies the store keeps included. The copies in `spare` stay in use by the site. With `keepEmpty` no entry is dropped: an entry
 * that only the site used stays, with no site, so the index only shrinks and nothing it names has to be written down elsewhere first.
 */
export function planForget (held: ReadonlyMap<string, LibraryRecord>, layout: KeptLayout, origin: string, spare?: ReadonlySet<string>, keepEmpty = false): ForgetPlan | undefined {
  const kept = readableKept(layout)
  const records = new Map(held)
  const touched = new Set<string>()
  const gone = new Set<string>()
  for (const sha256 of new Set([...held.keys(), ...kept.keys()])) {
    if (spare?.has(sha256) === true) continue
    const own = held.get(sha256)
    const entries = [...own === undefined ? [] : [own], ...(kept.get(sha256) ?? []).map((entry) => entry.record)]
    if (!entries.some((entry) => entry.usedBy.includes(origin))) continue
    touched.add(sha256)
    const others = new Set(entries.flatMap((entry) => entry.usedBy).filter((each) => each !== origin))
    if (others.size === 0) {
      if (own !== undefined && keepEmpty) records.set(sha256, { ...own, usedBy: [] })
      else records.delete(sha256)
      gone.add(sha256)
      continue
    }
    if (own === undefined) continue
    const rest = own.usedBy.filter((each) => each !== origin)
    // The sites of every repeat may add up to more than one record is read with.
    records.set(sha256, { ...own, usedBy: rest.length > 0 ? rest : [...others].slice(0, MAX_USED_BY) })
  }
  if (touched.size === 0) return undefined
  const after = withoutSite(layout, origin, touched, gone, keepEmpty)
  const lost = !keepEmpty && ([...gone].some((sha256) => layout.carried.has(sha256)) || after.dropped.some(hasUnknownKeys))
  return { records, layout: after.layout, gone, lost }
}
