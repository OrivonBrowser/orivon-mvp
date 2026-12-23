// The count a pass carries of the changes of the settings, for whoever must act on an edit that no ordinary address shows.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProxyMirror } from '../proxy-mirror.js'
import type { MirrorPass } from '../proxy-mirror.js'
import type { SystemSettings } from '../settings-source.js'

const PROXY = 'PROXY proxy.test:3128'
const manual = (exceptions: readonly string[]): SystemSettings => ({ kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions })

afterEach(() => { vi.useRealTimers() })

/** The revision after a read of each of `reads` in turn; `text` is what the script a read names says then. */
async function revisions (reads: ReadonlyArray<{ readonly settings: SystemSettings, readonly text?: string }>): Promise<number[]> {
  // A failed read is made again on a timer, which must not come in between.
  vi.useFakeTimers()
  let now = reads[0]
  const heard: MirrorPass[] = []
  const mirror = createProxyMirror({
    source: 'gnome',
    read: async () => now?.settings ?? { kind: 'none' },
    fetchScript: async () => now?.text ?? '',
    systemAnswer: async () => PROXY,
    check: { set: async () => {}, answer: async () => PROXY },
    apply: async () => true,
    log: () => {}
  })
  mirror.onPass((pass) => { heard.push(pass) })
  for (const read of reads) {
    now = read
    vi.setSystemTime(Date.now() + 60 * 60_000)
    await mirror.refresh()
  }
  mirror.stop()
  return heard.map((pass) => pass.revision)
}

describe('the revision of the settings', () => {
  it('moves for an edit no ordinary address shows, and not for a read that failed or found the same', async () => {
    const [first, edited] = [manual(['localhost']), manual(['localhost', '*.lan'])]
    expect(await revisions([{ settings: first }, { settings: first }, { settings: { kind: 'unreadable' } }, { settings: first }, { settings: edited }])).toEqual([1, 1, 1, 1, 2])
  })

  it('moves for another script, and for another text of the same one', async () => {
    const [one, two] = [{ kind: 'script', url: 'http://wpad.test/1.pac' } as const, { kind: 'script', url: 'http://wpad.test/2.pac' } as const]
    const seen = await revisions([{ settings: one, text: 'a' }, { settings: one, text: 'a' }, { settings: one, text: 'b' }, { settings: two, text: 'b' }])
    expect(seen[1]).toBe(seen[0])
    expect(seen[2]).toBeGreaterThan(seen[1] ?? 0)
    expect(seen[3]).toBeGreaterThan(seen[2] ?? 0)
  })
})
