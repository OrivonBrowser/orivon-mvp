import { describe, expect, it, vi } from 'vitest'
import { createFolderImporter } from '../import-site.js'
import type { ImportDeps } from '../import-site.js'
import type { SiteBusy } from '../site-busy.js'

const ORIGIN = 'https://site.example'
const FOLDER = { files: [{ relative: 'a.txt', size: 4 }], folders: [], bytes: 4 }

function rig (over: Partial<ImportDeps<null>> = {}): { deps: ImportDeps<null>, log: string[], busy: SiteBusy[] } {
  const log: string[] = []
  const busy: SiteBusy[] = [null]
  const deps: ImportDeps<null> = {
    isPrivate: false,
    busy: async () => { log.push('busy'); return busy.length > 1 ? busy.shift() ?? null : busy[0] ?? null },
    keepsFiles: async () => true,
    display: () => 'site.example',
    pickFolder: async (title) => { log.push(`pick ${title}`); return '/chosen/lounge-home' },
    walk: async () => { log.push('walk'); return { ok: true, folder: FOLDER } },
    ask: async (spec) => { log.push(`ask ${spec.title ?? ''}`); return { response: 0, checkboxChecked: false, clicked: true } },
    quotaBytes: async () => undefined,
    replaceFiles: async () => { log.push('replace'); return { ok: true, bytes: 4 } },
    changed: () => { log.push('changed') },
    ...over
  }
  return { deps, log, busy }
}

describe('createFolderImporter', () => {
  it('checks the site, picks, walks, asks, swaps and tells the page, in that order', async () => {
    const { deps, log } = rig()
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: true, imported: { files: 1, bytes: 4 }, source: 'lounge-home' })
    expect(log).toEqual(['busy', 'pick Import a folder into site.example', 'walk', 'ask Replace the files of site.example?', 'busy', 'replace', 'changed'])
  })

  it('refuses in a private window before anything else', async () => {
    const { deps, log } = rig({ isPrivate: true })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'private' })
    expect(log).toEqual([])
  })

  it.each(['open', 'background', 'copying'] as const)('refuses a site that is %s before picking', async (busyNow) => {
    const { deps, log, busy } = rig()
    busy[0] = busyNow
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: busyNow })
    expect(log).toEqual(['busy'])
  })

  it('refuses when a tab opened while the question was up, and swaps nothing', async () => {
    const { deps, log, busy } = rig()
    busy.push('open')
    busy[0] = null
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'open' })
    expect(log).not.toContain('replace')
    expect(log).not.toContain('changed')
  })

  it('refuses a site that keeps no files', async () => {
    const { deps, log } = rig({ keepsFiles: async () => false })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'no-files' })
    expect(log).toEqual(['busy'])
  })

  it('changes nothing when the picker is cancelled', async () => {
    const { deps, log } = rig({ pickFolder: async () => undefined })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).toEqual(['busy'])
  })

  it.each([
    [{ ok: false, reason: 'link', name: 'sub/l' }, { ok: false, reason: 'link', detail: 'sub/l' }],
    [{ ok: false, reason: 'special', name: 'p' }, { ok: false, reason: 'special', detail: 'p' }],
    [{ ok: false, reason: 'name', name: 'aux' }, { ok: false, reason: 'name', detail: 'aux' }],
    [{ ok: false, reason: 'too-many' }, { ok: false, reason: 'too-many' }],
    [{ ok: false, reason: 'too-large' }, { ok: false, reason: 'too-large' }],
    [{ ok: false, reason: 'unreadable' }, { ok: false, reason: 'failed' }]
  ])('words a refused walk %j as %j without asking', async (walked, reply) => {
    const { deps, log } = rig({ walk: async () => walked as never })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual(reply)
    expect(log.some((entry) => entry.startsWith('ask'))).toBe(false)
  })

  it('refuses a folder over the declared quota before asking', async () => {
    const { deps, log } = rig({ quotaBytes: async () => 3 })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'quota', detail: 3, size: 4 })
    expect(log.some((entry) => entry.startsWith('ask'))).toBe(false)
  })

  it.each([0, 1])('swaps nothing when the question is answered with button %d but not clicked', async (response) => {
    const { deps, log } = rig({ ask: async () => ({ response, checkboxChecked: false }) })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).not.toContain('replace')
  })

  it('swaps nothing on Cancel', async () => {
    const { deps, log } = rig({ ask: async () => ({ response: 1, checkboxChecked: false, clicked: true }) })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).not.toContain('replace')
  })

  it('reports a failed swap and does not tell the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { deps, log } = rig({ replaceFiles: async () => ({ ok: false, reason: 'failed' }) })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    expect(log).not.toContain('changed')
  })

  it('reports a quota refusal of the swap with the quota', async () => {
    const { deps } = rig({ quotaBytes: async () => 100, replaceFiles: async () => ({ ok: false, reason: 'quota', bytes: 200 }) })
    expect(await createFolderImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'quota', detail: 100, size: 200 })
  })

  it('turns a thrown error into a failure, and frees the site for the next import', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let throwNow = true
    const { deps } = rig({ walk: async () => { if (throwNow) throw new Error('boom'); return { ok: true, folder: FOLDER } } })
    const importer = createFolderImporter(deps)
    expect(await importer(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    throwNow = false
    expect((await importer(ORIGIN, null)).ok).toBe(true)
  })

  it('refuses a second import into the same site while one is under way', async () => {
    let release: (value: string | undefined) => void = () => {}
    const { deps } = rig({ pickFolder: async () => await new Promise<string | undefined>((resolve) => { release = resolve }) })
    const importer = createFolderImporter(deps)
    const first = importer(ORIGIN, null)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await importer(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    release(undefined)
    expect(await first).toEqual({ ok: false, reason: 'cancelled' })
  })
})
