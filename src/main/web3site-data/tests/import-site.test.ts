import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createImporter } from '../import-site.js'
import type { ImportDeps, PermissionRow } from '../import-site.js'
import type { SiteArchive } from '../site-archive-reader.js'
import type { SiteBusy } from '../site-busy.js'

const ORIGIN = 'https://site.example'
const FOLDER = { files: [{ relative: 'a.txt', size: 4 }], folders: [], bytes: 4 }
const FS_ROW: PermissionRow = { capability: 'fs', on: false, canTurnOn: true, warning: false, message: 'Keep files', patterns: [] }
const NET_ROW: PermissionRow = { capability: 'tcp.connect', on: false, canTurnOn: true, warning: true, message: 'Connect', patterns: ['a:1'] }

function archive (over: Partial<SiteArchive['manifest']> = {}, parts: Partial<SiteArchive> = {}): SiteArchive {
  return {
    manifest: { format: 'orivon-site-export/1', origin: ORIGIN, name: 'A', exportedAt: '2026-10-26T12:00:00Z', orivonVersion: '1', files: { count: 2, bytes: 8 }, storage: { cookies: 1, localStorageItems: 2, databases: 3, records: 4, bytes: 5 }, permissions: { capabilities: [{ capability: 'fs', patterns: [] }, { capability: 'tcp.connect', patterns: [] }], declined: ['id'], linkSchemes: ['magnet'] }, keptOffline: null, ...over },
    notUnderstood: [],
    files: [{ relative: 'a', size: 4 }, { relative: 'b', size: 4 }],
    fileBytes: 8,
    storage: { cookies: 1, localStorageItems: 2, databases: 3, records: 4, bytes: 5 },
    storageSource: { read: async () => '' },
    writeFiles: async () => 8,
    ...parts
  }
}

type Answers = Record<string, { response: number, chosen?: string[], clicked?: true }>

/** The rig answers a question by its title: Folder... / Export file... for the choice, then whatever `answers` says. */
function rig (answers: Answers = {}, over: Partial<ImportDeps<null>> = {}): { deps: ImportDeps<null>, log: string[], busy: SiteBusy[], asked: Array<{ title: string, spec: Parameters<ImportDeps<null>['ask']>[0] }> } {
  const log: string[] = []
  const busy: SiteBusy[] = [null]
  const asked: Array<{ title: string, spec: Parameters<ImportDeps<null>['ask']>[0] }> = []
  const base: Answers = { 'Import into site.example': { response: 0, clicked: true }, 'Replace the files of site.example?': { response: 0, clicked: true }, 'Replace what site.example keeps?': { response: 0, clicked: true }, 'site.example': { response: 0, clicked: true, chosen: ['fs', 'tcp.connect'] } }
  const deps: ImportDeps<null> = {
    isPrivate: false,
    busy: async () => { log.push('busy'); return busy.length > 1 ? busy.shift() ?? null : busy[0] ?? null },
    keepsFiles: async () => true,
    display: () => 'site.example',
    pickFolder: async (title) => { log.push(`pickFolder ${title}`); return '/chosen/lounge-home' },
    pickFile: async (title) => { log.push(`pickFile ${title}`); return '/downloads/site.orivon-site.zip' },
    walk: async () => { log.push('walk'); return { ok: true, folder: FOLDER } },
    copyFolder: async () => 4,
    readArchive: async () => { log.push('readArchive'); return { ok: true, archive: archive() } },
    checkStorage: async () => { log.push('checkStorage'); return { ok: true, counts: { cookies: 1, databases: 3, localStorageItems: 2 } } },
    importStorage: async (_origin, _source, mayWrite) => { log.push('importStorage'); return await mayWrite() ? { ok: true } : { ok: false, reason: 'busy' } },
    ask: async (spec) => {
      const title = spec.title ?? ''
      log.push(`ask ${title}`)
      asked.push({ title, spec })
      const answer = { ...base, ...answers }[title] ?? { response: spec.cancelId }
      return { response: answer.response, checkboxChecked: false, ...(answer.clicked === true ? { clicked: true as const } : {}), ...(answer.chosen === undefined ? {} : { chosen: answer.chosen }) }
    },
    quotaBytes: async () => undefined,
    replaceFiles: async (_origin, write) => { log.push('replace'); return { ok: true, bytes: await write('/staged') } },
    permissionRows: async () => [FS_ROW, NET_ROW],
    givePermission: async (_origin, row) => { log.push(`give ${row.capability}`); return true },
    recordDeclined: async (_origin, capabilities) => { log.push(`declined ${capabilities.join(',')}`) },
    keptOffline: async () => false,
    changed: () => { log.push('changed') },
    ...over
  }
  return { deps, log, busy, asked }
}

const folderChoice: Answers = { 'Import into site.example': { response: 1, clicked: true } }
const exportChoice: Answers = { 'Import into site.example': { response: 0, clicked: true } }

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('createImporter: before anything is asked', () => {
  it('refuses in a private window', async () => {
    const { deps, log } = rig({}, { isPrivate: true })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'private' })
    expect(log).toEqual([])
  })

  it.each(['open', 'background', 'copying'] as const)('refuses a site that is %s before the choice', async (busyNow) => {
    const { deps, log, busy } = rig()
    busy[0] = busyNow
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: busyNow })
    expect(log).toEqual(['busy'])
  })

  it('asks what to import first, and Cancel or a way out changes nothing', async () => {
    const { deps, log, asked } = rig({ 'Import into site.example': { response: 2, clicked: true } })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).toEqual(['busy', 'ask Import into site.example'])
    expect(asked[0]?.spec.buttons).toEqual(['Export file...', 'Folder...', 'Cancel'])
    const way = rig({ 'Import into site.example': { response: 0 } })
    expect(await createImporter(way.deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
  })

  it('refuses a second import into the same site while one is under way', async () => {
    let release: (value: string | undefined) => void = () => {}
    const { deps } = rig(folderChoice, { pickFolder: async () => await new Promise<string | undefined>((resolve) => { release = resolve }) })
    const importer = createImporter(deps)
    const first = importer(ORIGIN, null)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await importer(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    release(undefined)
    expect(await first).toEqual({ ok: false, reason: 'cancelled' })
  })

  it('turns a thrown error into a failure, and frees the site', async () => {
    let throwNow = true
    const { deps } = rig(folderChoice, { walk: async () => { if (throwNow) throw new Error('boom'); return { ok: true, folder: FOLDER } } })
    const importer = createImporter(deps)
    expect(await importer(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    throwNow = false
    expect((await importer(ORIGIN, null)).ok).toBe(true)
  })
})

describe('createImporter: a folder', () => {
  it('picks, walks, asks, swaps and tells the page, in that order, and touches no storage or permission', async () => {
    const { deps, log } = rig(folderChoice)
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: true, kind: 'folder', imported: { files: 1, bytes: 4 }, source: 'lounge-home' })
    expect(log).toEqual(['busy', 'ask Import into site.example', 'pickFolder Import a folder into site.example', 'walk', 'ask Replace the files of site.example?', 'busy', 'replace', 'changed'])
  })

  it('refuses a site that keeps no files', async () => {
    const { deps } = rig(folderChoice, { keepsFiles: async () => false })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'no-files' })
  })

  it('changes nothing when the picker is cancelled', async () => {
    const { deps, log } = rig(folderChoice, { pickFolder: async () => undefined })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).not.toContain('replace')
  })

  it.each([
    [{ ok: false, reason: 'link', name: 'sub/l' }, { ok: false, reason: 'link', detail: 'sub/l' }],
    [{ ok: false, reason: 'special', name: 'p' }, { ok: false, reason: 'special', detail: 'p' }],
    [{ ok: false, reason: 'name', name: 'aux' }, { ok: false, reason: 'name', detail: 'aux' }],
    [{ ok: false, reason: 'too-many' }, { ok: false, reason: 'too-many' }],
    [{ ok: false, reason: 'too-large' }, { ok: false, reason: 'too-large' }],
    [{ ok: false, reason: 'unreadable' }, { ok: false, reason: 'failed' }]
  ])('words a refused walk %j as %j without asking to replace', async (walked, reply) => {
    const { deps, log } = rig(folderChoice, { walk: async () => walked as never })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual(reply)
    expect(log.some((entry) => entry.startsWith('ask Replace'))).toBe(false)
  })

  it('refuses a folder over the declared quota before asking to replace', async () => {
    const { deps, log } = rig(folderChoice, { quotaBytes: async () => 3 })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'quota', detail: 3, size: 4 })
    expect(log.some((entry) => entry.startsWith('ask Replace'))).toBe(false)
  })

  it.each([[{ response: 1, clicked: true as const }], [{ response: 0 }]])('swaps nothing for the answer %j', async (answer) => {
    const { deps, log } = rig({ ...folderChoice, 'Replace the files of site.example?': answer })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(log).not.toContain('replace')
  })

  it('refuses when a tab opened while the question was up, and swaps nothing', async () => {
    const { deps, log, busy } = rig(folderChoice)
    busy.push('open')
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'open' })
    expect(log).not.toContain('replace')
    expect(log).not.toContain('changed')
  })

  it('hands the swap a check that asks again, so a tab opened while the files were staged stops it', async () => {
    let state: SiteBusy = null
    const { deps, log } = rig(folderChoice, {
      busy: async () => state,
      replaceFiles: async (_origin, write, options) => {
        await write('/staged')
        state = 'open'
        const busy = await options.busy?.() ?? null
        return busy === null ? { ok: true, bytes: 4 } : { ok: false, reason: 'busy', busy }
      }
    })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'open' })
    expect(log).not.toContain('changed')
  })

  it('reports a failed swap without telling the page, and a quota refusal of the swap with the quota', async () => {
    const failed = rig(folderChoice, { replaceFiles: async () => ({ ok: false, reason: 'failed' }) })
    expect(await createImporter(failed.deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    expect(failed.log).not.toContain('changed')
    const over = rig(folderChoice, { quotaBytes: async () => 100, replaceFiles: async () => ({ ok: false, reason: 'quota', bytes: 200 }) })
    expect(await createImporter(over.deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'quota', detail: 100, size: 200 })
  })
})

describe('createImporter: an export', () => {
  it('imports an export and reports what came in', async () => {
    const { deps } = rig(exportChoice)
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({
      ok: true, kind: 'archive', imported: { files: 2, bytes: 8 }, source: 'site.orivon-site.zip', storage: 'imported', permissions: 2, notes: [], notUnderstood: 0
    })
  })

  it('runs its steps in this order', async () => {
    const { deps, log } = rig(exportChoice)
    await createImporter(deps)(ORIGIN, null)
    expect(log).toEqual([
      'busy', 'ask Import into site.example', 'pickFile Import into site.example', 'readArchive', 'checkStorage', 'ask Replace what site.example keeps?',
      'busy', 'replace', 'importStorage', 'busy', 'ask site.example', 'declined id', 'give fs', 'give tcp.connect', 'changed'
    ])
  })

  it('shows the permissions question with one switch per archived permission the current version asks for, and gives only the ones left on', async () => {
    const { deps, log, asked } = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['fs'] } })
    const reply = await createImporter(deps)(ORIGIN, null)
    expect(reply).toMatchObject({ ok: true, permissions: 1 })
    expect(log).toContain('give fs')
    expect(log).not.toContain('give tcp.connect')
    const question = asked.find((entry) => entry.title === 'site.example')?.spec
    expect(question?.choices?.map((choice) => choice.id)).toEqual(['fs', 'tcp.connect'])
    expect(question?.detail).toBe('Not restored: the kinds of link it opened (magnet); it asks again when it needs them.')
  })

  it('offers only what the current manifest still declares, counting the rest as not offered', async () => {
    const { deps, asked } = rig(exportChoice, { permissionRows: async () => [FS_ROW, { ...NET_ROW, canTurnOn: false }] })
    await createImporter(deps)(ORIGIN, null)
    const question = asked.find((entry) => entry.title === 'site.example')?.spec
    expect(question?.choices?.map((choice) => choice.id)).toEqual(['fs'])
    expect(question?.detail).toContain('Not offered: 1 permission this version does not ask for.')
  })

  it('gives nothing and records nothing on Not now', async () => {
    const { deps, log } = rig({ ...exportChoice, 'site.example': { response: 1, clicked: true } })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
    expect(log.some((entry) => entry.startsWith('give') || entry.startsWith('declined'))).toBe(false)
  })

  it('does not ask for permissions of a site not registered this run, and says so', async () => {
    const { deps, log } = rig(exportChoice, { permissionRows: async () => undefined })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0, notes: ['permissions-not-registered'] })
    expect(log).not.toContain('ask site.example')
  })

  it('does not ask for permissions when the export lists none', async () => {
    const { deps, log } = rig(exportChoice, { readArchive: async () => ({ ok: true, archive: archive({ permissions: { capabilities: [], declined: [], linkSchemes: [] } }) }) })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0, notes: [] })
    expect(log).not.toContain('ask site.example')
  })

  it('notes an export kept offline where the site is not kept offline here', async () => {
    const kept = { version: '1', root: null, bundleHash: 'h', pinnedAt: 1 }
    const here = rig(exportChoice, { readArchive: async () => ({ ok: true, archive: archive({ keptOffline: kept }) }) })
    expect(await createImporter(here.deps)(ORIGIN, null)).toMatchObject({ notes: ['kept-offline'] })
    const already = rig(exportChoice, { keptOffline: async () => true, readArchive: async () => ({ ok: true, archive: archive({ keptOffline: kept }) }) })
    expect(await createImporter(already.deps)(ORIGIN, null)).toMatchObject({ notes: [] })
  })

  it('reports an export with no storage, and the parts it did not understand', async () => {
    const { deps, log } = rig(exportChoice, { readArchive: async () => ({ ok: true, archive: archive({ storage: { leftOut: 'open' } }, { storage: null, storageSource: undefined, notUnderstood: ['future', 'folder.extras'] }) }) })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ storage: 'not-in-export', notUnderstood: 2 })
    expect(log).not.toContain('checkStorage')
    expect(log).not.toContain('importStorage')
  })

  it('writes the storage only if the busy check right before says nothing uses the site', async () => {
    const { deps, log, busy } = rig(exportChoice)
    // busy answers: start, after the question, then the storage check finds a tab.
    busy.length = 0
    busy.push(null, null, 'open')
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, storage: 'busy' })
    expect(log).toContain('importStorage')
  })

  it('reports a storage import that failed, and still asks about the permissions', async () => {
    const { deps, log } = rig(exportChoice, { importStorage: async () => ({ ok: false, reason: 'failed' }) })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, storage: 'failed', permissions: 2 })
    expect(log).toContain('give fs')
  })

  it('refuses a damaged export before asking, with the words', async () => {
    const { deps, log } = rig(exportChoice, { readArchive: async () => ({ ok: false, reason: 'damaged', detail: 'a path climbs out' }) })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'damaged', detail: 'a path climbs out' })
    expect(log.some((entry) => entry.startsWith('ask Replace'))).toBe(false)
    expect(log).not.toContain('replace')
  })

  it.each(['other-origin', 'not-export', 'newer', 'name'] as const)('passes the refusal %s on with its detail', async (reason) => {
    const { deps } = rig(exportChoice, { readArchive: async () => ({ ok: false, reason, detail: 'x' }) })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason, detail: 'x' })
  })

  it('words the question with the storage it checked, not the counts the manifest claims', async () => {
    const understated = { cookies: 0, localStorageItems: 0, databases: 0, records: 0, bytes: 0 }
    const { deps, asked } = rig(exportChoice, {
      readArchive: async () => ({ ok: true, archive: archive({ storage: understated }, { storage: understated }) }),
      checkStorage: async () => ({ ok: true, counts: { cookies: 4, databases: 2, localStorageItems: 9 } })
    })
    await createImporter(deps)(ORIGIN, null)
    const detail = asked.find((entry) => entry.title === 'Replace what site.example keeps?')?.spec.detail
    expect(detail).toContain('Browser storage: 4 cookies, 2 databases, 9 items')
    expect(detail).not.toContain('0 cookies')
  })

  it('hands the swap a check that asks again, and reports what held the site', async () => {
    let state: SiteBusy = null
    const { deps, log } = rig(exportChoice, {
      busy: async () => state,
      replaceFiles: async (_origin, write, options) => {
        await write('/staged')
        state = 'background'
        const busy = await options.busy?.() ?? null
        return busy === null ? { ok: true, bytes: 8 } : { ok: false, reason: 'busy', busy }
      }
    })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'background' })
    expect(log).not.toContain('importStorage')
    expect(log).not.toContain('changed')
  })

  it('refuses a storage copy that does not check out, before asking', async () => {
    const { deps, log } = rig(exportChoice, { checkStorage: async () => ({ ok: false, detail: 'counts differ' }) })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'damaged', detail: 'counts differ' })
    expect(log).not.toContain('replace')
  })

  it('refuses files over the declared quota before asking', async () => {
    const { deps } = rig(exportChoice, { quotaBytes: async () => 7 })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'quota', detail: 7, size: 8 })
  })

  it('swaps nothing on Cancel, and nothing when the file picker is cancelled', async () => {
    const cancelled = rig({ ...exportChoice, 'Replace what site.example keeps?': { response: 1, clicked: true } })
    expect(await createImporter(cancelled.deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(cancelled.log).not.toContain('replace')
    const none = rig(exportChoice, { pickFile: async () => undefined })
    expect(await createImporter(none.deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'cancelled' })
    expect(none.log).not.toContain('readArchive')
  })

  it('does not touch storage or permissions when the files could not be swapped', async () => {
    const { deps, log } = rig(exportChoice, { replaceFiles: async () => ({ ok: false, reason: 'failed' }) })
    expect(await createImporter(deps)(ORIGIN, null)).toEqual({ ok: false, reason: 'failed' })
    expect(log).not.toContain('importStorage')
    expect(log).not.toContain('changed')
  })

  it('names only plain scheme names, at most eight, from an archive that is not trusted', async () => {
    const hostile = ['x); nothing here needs your attention (', 'Magnet', 'a'.repeat(40), ...Array.from({ length: 10 }, (_, n) => `s${String(n)}`)]
    const { deps, asked } = rig(exportChoice, { readArchive: async () => ({ ok: true, archive: archive({ permissions: { capabilities: [{ capability: 'fs', patterns: [] }], declined: [], linkSchemes: hostile } }) }) })
    await createImporter(deps)(ORIGIN, null)
    const detail = asked.find((entry) => entry.title === 'site.example')?.spec.detail
    expect(detail).toBe('Not restored: the kinds of link it opened (s0, s1, s2, s3, s4, s5, s6, s7); it asks again when it needs them.')
  })

  it('records no declines when nothing is offered, since the person pressed nothing', async () => {
    const { deps, log } = rig(exportChoice, { permissionRows: async () => [] })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
    expect(log).not.toContain('declined id')
    expect(log).not.toContain('ask site.example')
  })
})
