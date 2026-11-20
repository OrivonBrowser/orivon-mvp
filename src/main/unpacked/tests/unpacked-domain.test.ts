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
  const showFile = vi.fn()
  const openReport = vi.fn()
  const domain = integrationsDomain({ service: rig.made.integrations, modules: [], unpacked: host, showFile, openReport })
  const ask = async (command: object): Promise<unknown> => await domain.handle(command, caller)
  return { rig, ask, showFile, openReport, list: async () => await ask({ type: 'list' }) as PageList }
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

  it('answers for a folder whose first add was refused as for any other: it is listed with why, and Reload, Show folder, Copy log, Report and Remove name it', async () => {
    const { rig, ask, list, showFile, openReport } = started()
    setProblemNoter(() => 'note-1')
    await ask({ type: 'unpacked.setOn', on: true })
    rig.put({ 'index.html': '<!doctype html>' })
    const NO_MANIFEST = 'Orivon cannot load this folder: the files hold no /.well-known/orivon.json.'
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'refused', origin: rig.origin, words: NO_MANIFEST })

    const answered = await ask({ type: 'unpacked.list' }) as { folders: Record<string, unknown>[] }
    expect(answered.folders).toEqual([{
      origin: rig.origin,
      path: rig.folder,
      basename: nameOf(rig.folder),
      host: new URL(rig.origin).hostname,
      declarations: [],
      state: { kind: 'refused', words: NO_MANIFEST },
      lastOutcome: expect.objectContaining({ kind: 'refused', words: NO_MANIFEST, problem: 'note-1' })
    }])
    expect(answered.folders[0]).not.toHaveProperty('bundleHash')
    expect((await list()).unpacked).toEqual({ on: true, count: 1 })

    expect(await ask({ type: 'unpacked.showFolder', origin: rig.origin })).toEqual({ ok: true })
    expect(showFile).toHaveBeenCalledWith(rig.folder)
    expect(await ask({ type: 'unpacked.report', origin: rig.origin })).toEqual({ ok: true })
    expect(openReport).toHaveBeenCalledWith('/problem/note-1', caller)
    const log = (await ask({ type: 'unpacked.log', origin: rig.origin }) as { ok: true, copy: string }).copy.split('\n')
    expect(log).toEqual(expect.arrayContaining([`Folder: ${rig.folder}`, `Origin: ${rig.origin}`, `  ${NO_MANIFEST}`, 'Report: /problem/note-1']))
    expect(log.some((line) => line.startsWith('Bundle:'))).toBe(false)

    expect(await ask({ type: 'unpacked.reload', origin: rig.origin })).toEqual({ kind: 'refused', origin: rig.origin, words: NO_MANIFEST })
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    expect(await ask({ type: 'unpacked.reload', origin: rig.origin })).toMatchObject({ kind: 'loaded', origin: rig.origin })
    expect((await ask({ type: 'unpacked.list' }) as { folders: { state: unknown }[] }).folders.map((folder) => folder.state)).toEqual([{ kind: 'loaded', count: 2 }])
  })

  it('removes a folder whose first add was refused, which leaves no card and no count', async () => {
    const { rig, ask, list } = started()
    await ask({ type: 'unpacked.setOn', on: true })
    rig.put({ 'index.html': '<!doctype html>' })
    await ask({ type: 'unpacked.add' })
    expect(await ask({ type: 'unpacked.remove', origin: rig.origin })).toEqual({ ok: true })
    expect((await ask({ type: 'unpacked.list' }) as { folders: unknown[] }).folders).toEqual([])
    expect((await list()).unpacked).toEqual({ on: true, count: 0 })
    expect(await ask({ type: 'unpacked.reload', origin: rig.origin })).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('holds no folder in a private window, whatever the switch says: every command says so', async () => {
    const { rig, ask } = started({ privateSession: true })
    await ask({ type: 'unpacked.setOn', on: true })
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: true, folders: [] })
    expect(await ask({ type: 'unpacked.add' })).toMatchObject({ kind: 'unavailable' })
    expect(rig.made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })
})
