// The packages the browser holds, read from main with no page drawn, so Settings' search finds a package by its title from every section: once now and again
// after each change main announces, for as long as the page lives. Reads that overlap are folded into one more read, and a read that fails leaves the last answer.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { PackagesFeed } from './packages-feed.js'
import type { PackageCard } from './types.js'

export function watchPackages (set: (cards: readonly PackageCard[]) => void, bridge: OrivonInternal = internalBridge()): void {
  const feed = new PackagesFeed(async (type, body) => await bridge.request('integrations', { ...body, type }))
  let reading = false
  let again = false
  async function read (): Promise<void> {
    if (reading) { again = true; return }
    reading = true
    do {
      again = false
      feed.invalidate()
      try {
        await feed.refresh()
        if (feed.available) set(feed.cards)
      } catch {
        // The search keeps the packages it had, and a change announced meanwhile is still read.
      }
    } while (again)
    reading = false
  }
  bridge.onEvent((topic) => { if (topic === 'integrations.changed') void read() })
  void read()
}
