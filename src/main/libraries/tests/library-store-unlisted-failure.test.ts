import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTHING_NAMED, cleanRigs, entryOf, filesOf, hashOf, indexOf, rig } from './store-rig.js'

/** The names of the files whose removal the folder refuses. */
const refused = vi.hoisted(() => new Set<string>())

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    rmSync: (path: Parameters<typeof actual.rmSync>[0], options?: Parameters<typeof actual.rmSync>[1]) => {
      if (typeof path === 'string' && [...refused].some((name) => path.endsWith(name))) throw Object.assign(new Error(`EBUSY: the file is in use, unlink '${path}'`), { code: 'EBUSY' })
      actual.rmSync(path, options)
    }
  }
})

afterEach(() => {
  refused.clear()
  cleanRigs()
})

describe('removing the copies the list does not show when the folder refuses some', () => {
  it('removes the others, counts the ones that stayed, and says both in the log and the report', async () => {
    const { start, put, index, wasm, logged, noted, root } = rig()
    put('listed')
    put('goes')
    put('stays')
    put('goes too')
    index(indexOf([entryOf('listed')], { inherited: [hashOf('stays')], mirror: 7 }))
    const store = start({ named: NOTHING_NAMED })
    refused.add(`${hashOf('stays')}.wasm`)
    noted.length = 0
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 2, failed: 1 })
    expect(wasm()).toEqual(filesOf('listed', 'stays'))
    expect(store.status().unlisted.count).toBe(1)
    expect(logged.join('\n')).toContain('could not be removed: 1')
    expect(logged.join('\n')).toContain('a copy could not be removed (EBUSY)')
    for (const word of [root, hashOf('stays'), hashOf('goes')]) expect(logged.join('\n')).not.toContain(word)
    expect(noted.map((problem) => problem.code)).toEqual(['unlisted-removed'])
    expect(noted[0]?.summary).toContain('1 could not be removed')
  })
})
