// Whether something in Integrations needs the person, read from the registry with no page drawn: Settings' line for the section
// carries the dot from every section of Settings, not only while this one is open.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { needsAttention } from './model.js'
import { readList } from './state.js'

/**
 * Calls `set` with whether something needs the person, once now and again after each change main announces. Reads that overlap are
 * folded into one more read, and a read that fails leaves the last answer. Returns the way to stop.
 */
export function watchAttention (set: (needs: boolean) => void, bridge: OrivonInternal = internalBridge()): () => void {
  let stopped = false
  let reading = false
  let again = false
  async function read (): Promise<void> {
    if (reading) { again = true; return }
    reading = true
    try {
      do {
        again = false
        const list = await readList(bridge)
        if (list !== undefined && !stopped) set(needsAttention(list))
      } while (again && !stopped)
    } catch {
      // The line keeps what it said.
    } finally {
      reading = false
    }
  }
  const stopHearing = bridge.onEvent((topic) => { if (topic === 'integrations.changed') void read() })
  void read()
  return () => { stopped = true; stopHearing() }
}
