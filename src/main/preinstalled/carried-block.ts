// What a package the build carries says of itself, kept for a profile an earlier build added it to. The profile's names of packages hold, for each package, the `package` block its manifest gave when the packet
// was added or last updated (`PackageRecord.info`): the summary its card says and the page its card opens, with the declaration that draws the page. A record an earlier build wrote can lack either, so the card draws no "Open GUI" and its page says the
// package has none. At the start, once the packets' files are read and checked against the build's hashes, each carried package whose record lacks the summary or the GUI block (the page, taken with its declaration) takes it from the block of the build's own
// manifest of the same packet (`PackageNames.complete`): a member the record holds stays, a record that holds a page of its own takes no declaration for it, nothing else of the record or of the packet's rows changes, and a package the build does not carry is never read.
import type { PackageNames } from '../integrations/package-names.js'
import type { CarriedBlock } from './listed.js'

/** The names of the packages whose record took a member of the build's block, in `blocks`' order; each is said once, in `say`. */
export function completeCarried (blocks: readonly CarriedBlock[], names: Pick<PackageNames, 'of' | 'complete'>, say: (line: string) => void = () => {}): readonly string[] {
  const completed: string[] = []
  for (const { name, origin, info } of blocks) {
    // A record counts only for the name the build's list pairs with the origin, so a record of another name under the same origin is left as it is.
    if (names.of(origin)?.name !== name || !names.complete(origin, info)) continue
    completed.push(name)
    say(`[preinstalled] the package ${name} was added by an earlier build and kept no summary or GUI block of its own: it takes the ones this build's manifest gives`)
  }
  return completed
}
