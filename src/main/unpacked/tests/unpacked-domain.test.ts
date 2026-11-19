// The Integrations page's domain over a real runner of folders: the switch, the picker's folder, the list and the rows' site, a reload and a removal, as the page asks for them.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { integrationsDomain } from '../../integrations/integrations-domain.js'
import type { PageList } from '../../integrations/page-rows.js'
import type { UnpackedHost } from '../../integrations/unpacked-commands.js'
import { UNPACKED_OFF_WORDS, unpackedSite } from '../../integrations/unpacked-words.js'
import { arithmetic, calculatorFolder, nameOf, nodesAnswering, unpackedRig } from './unpacked-rig.js'
import type { UnpackedRig } from './unpacked-rig.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const rigs: UnpackedRig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

function started (over: { privateSession?: boolean } = {}) {
  const rig = unpackedRig({ nodes: nodesAnswering(arithmetic), ...over })
  rigs.push(rig)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  rig.put(calculatorFolder(new URL(rig.origin).hostname))
  let on = false
  const host: UnpackedHost = {
    runner: () => over.privateSession === true ? undefined : rig.unpacked,
    on: () => on,
    setOn: (next) => { on = next; return true },
    pickFolder: async () => rig.folder,
    questionCaller: () => undefined
  }
  const domain = integrationsDomain({ service: rig.made.integrations, modules: [], unpacked: host })
  const ask = async (command: object): Promise<unknown> => await domain.handle(command, caller)
  return { rig, ask, list: async () => await ask({ type: 'list' }) as PageList }
}

describe('the Integrations page over a real runner of folders', () => {
  it('lists no folder and no row of one while the switch is off, and a profile that never turned it on holds none', async () => {
    const { rig, ask, list } = started()
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: false, folders: [] })
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'unavailable', words: UNPACKED_OFF_WORDS })
    expect((await list()).unpacked).toEqual({ on: false, count: 0 })
    expect(rig.unpacked.folders()).toEqual([])
    expect(rig.made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('loads the folder the picker chose once the switch is on, and draws its rows as the folder\'s: its name where a site is drawn, and a count in the snapshot', async () => {
    const { rig, ask, list } = started()
    expect(await ask({ type: 'unpacked.setOn', on: true })).toEqual({ ok: true })
    expect(await ask({ type: 'unpacked.add' })).toMatchObject({ kind: 'loaded', origin: rig.origin })

    const answered = await ask({ type: 'unpacked.list' }) as { on: boolean, folders: { origin: string, basename: string, host: string, bundleHash: string }[] }
    expect(answered.on).toBe(true)
    expect(answered.folders).toEqual([expect.objectContaining({ origin: rig.origin, basename: nameOf(rig.folder), host: new URL(rig.origin).hostname })])
    expect(answered.folders[0]?.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)

    const shown = await list()
    expect(shown.unpacked).toEqual({ on: true, count: 1 })
    const sites = shown.rows.filter((row) => row.site !== undefined && row.site.startsWith('Unpacked')).map((row) => row.site)
    expect(sites.length).toBeGreaterThan(0)
    expect(new Set(sites)).toEqual(new Set([unpackedSite(nameOf(rig.folder))]))
  })

  it('reloads a folder it holds as nothing changed, and removes it with its rows', async () => {
    const { rig, ask, list } = started()
    await ask({ type: 'unpacked.setOn', on: true })
    await ask({ type: 'unpacked.add' })
    expect(await ask({ type: 'unpacked.reload', origin: rig.origin })).toMatchObject({ kind: 'unchanged', words: 'Nothing changed since the last load' })
    expect(await ask({ type: 'unpacked.remove', origin: rig.origin })).toEqual({ ok: true })
    expect((await ask({ type: 'unpacked.list' }) as { folders: unknown[] }).folders).toEqual([])
    expect((await list()).unpacked).toEqual({ on: true, count: 0 })
    expect(rig.made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('holds no folder in a private window, whatever the switch says: every command says so', async () => {
    const { rig, ask } = started({ privateSession: true })
    await ask({ type: 'unpacked.setOn', on: true })
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: true, folders: [] })
    expect(await ask({ type: 'unpacked.add' })).toMatchObject({ kind: 'unavailable' })
    expect(rig.made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })
})
