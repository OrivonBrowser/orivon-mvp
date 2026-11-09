// Whether something in Integrations needs the person, read from the registry with no page drawn: Settings' line for the section
// carries the dot from every section of Settings, not only while this one is open.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { needsAttention } from './model.js'
import { readList } from './state.js'

/**
 * Calls `set` with whether something needs the person, once now and again after each change main announces, for as long as the page
 * lives. Reads that overlap are folded into one more read, and a read that fails leaves the last answer. While `shown` says the body
 * of the section is on show it reports for itself, so nothing is read then.
 */
export function watchAttention (set: (needs: boolean) => void, shown: () => boolean, bridge: OrivonInternal = internalBridge()): void {
  let reading = false
  let again = false
  async function read (): Promise<void> {
    if (shown()) return
    if (reading) { again = true; return }
    reading = true
    do {
      again = false
      try {
        const list = await readList(bridge)
        if (list !== undefined) set(needsAttention(list))
      } catch {
        // The line keeps what it said, and a change announced meanwhile is still read.
      }
    } while (again && !shown())
    reading = false
  }
  bridge.onEvent((topic) => { if (topic === 'integrations.changed') void read() })
  void read()
}
