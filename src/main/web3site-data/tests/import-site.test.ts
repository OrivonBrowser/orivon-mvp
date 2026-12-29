import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import type { CodeFacts } from '../../consent/code-grant-words.js'
import { createImporter } from '../import-site.js'
import type { ImportDeps, PermissionRow } from '../import-site.js'
import type { SiteArchive } from '../site-archive-reader.js'
import type { PermissionsPart } from '../site-archive.js'
import type { SiteBusy } from '../site-busy.js'

const ORIGIN = 'https://site.example'
const FOLDER = { files: [{ relative: 'a.txt', size: 4 }], folders: [], bytes: 4 }
const FS_ROW: PermissionRow = { capability: 'fs', on: false, canTurnOn: true, warning: false, risk: 'medium', message: 'Keep files', patterns: [] }
const NET_ROW: PermissionRow = { capability: 'tcp.connect', on: false, canTurnOn: true, warning: true, risk: 'low', message: 'Connect', patterns: ['a:1'] }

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

const SCORE_FACTS: CodeFacts = { title: 'Web3 Score', icon: 'code-score', learns: { read: 'the sites you ask about' }, answeredBy: {} }
const NET_FACTS: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'the addresses you ask about', broadcast: 'the transactions you send' }, answeredBy: {} }
const FACTS: Record<string, CodeFacts | undefined> = { WEB3_SCORE_0_1: SCORE_FACTS, ETH_NET_0_1: NET_FACTS }
const REGISTRY: Record<string, PlanCode> = {
  WEB3_SCORE_0_1: { code: 'WEB3_SCORE_0_1', known: true, declined: false, groups: [{ id: 'read', words: 'See what your Web3 Score provider says about other sites', risk: 3, section: 'read', alreadyGranted: false }] },
  ETH_NET_0_1: { code: 'ETH_NET_0_1', known: true, declined: false, groups: [{ id: 'read', words: 'Read the chain', risk: 2, section: 'read', alreadyGranted: false }, { id: 'broadcast', words: 'Send transactions', risk: 8, section: 'write', alreadyGranted: false }] }
}
const planOf = (codes: readonly string[]): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: codes.map((code) => REGISTRY[code] ?? { code, known: false, groups: [], declined: false }) })
const SCORE_ARCHIVED: PermissionsPart = { capabilities: [], declined: [], linkSchemes: [], codeGrants: [{ code: 'WEB3_SCORE_0_1', groups: ['read'] }] }
const withCodes = (permissions: PermissionsPart): Partial<ImportDeps<null>> => ({ readArchive: async () => ({ ok: true, archive: archive({ permissions }) }) })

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
    codeGrantPlan: (_origin, codes) => { log.push(`plan ${codes.join(',')}`); return planOf(codes) },
    codeFactsOf: (code) => FACTS[code],
    refreshConnections: async () => {},
    giveCodeGrant: (_origin, code, groups) => { log.push(`give ${code} ${groups.join(',')}`); return true },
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

describe('createImporter: code grants in an export', () => {
  const both: PermissionsPart = { capabilities: [{ capability: 'fs', patterns: [] }], declined: [], linkSchemes: [], codeGrants: [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }] }

  it('asks once, with the code rows after the permission rows, and gives the code groups left on', async () => {
    const { deps, log, asked } = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['fs', 'r1', 'r2'] } }, withCodes(both))
    const reply = await createImporter(deps)(ORIGIN, null)
    expect(reply).toMatchObject({ ok: true, permissions: 3 })
    const question = asked.filter((entry) => entry.title === 'site.example')
    expect(question).toHaveLength(1)
    expect(question[0]?.spec.choices?.map((choice) => choice.id)).toEqual(['fs', 'r0', 'r1', 'r2'])
    expect(question[0]?.spec.choices?.slice(1).map((choice) => choice.tag)).toEqual(['ETH_NET_0_1', 'ETH_NET_0_1', 'WEB3_SCORE_0_1'])
    expect(question[0]?.spec.choices?.slice(1).map((choice) => choice.risk)).toEqual(['high', 'low', 'low'])
    expect(question[0]?.spec.doublePressWhenRisky).toEqual([0])
    expect(log).toContain('plan ETH_NET_0_1,WEB3_SCORE_0_1')
    expect(log.filter((entry) => entry.startsWith('give '))).toEqual(['give fs', 'give ETH_NET_0_1 read', 'give WEB3_SCORE_0_1 read'])
  })

  it('gives every group left on for a code in one grant', async () => {
    const { deps, log } = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['r0', 'r1'] } }, withCodes({ ...both, capabilities: [] }))
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 2 })
    expect(log.filter((entry) => entry.startsWith('give '))).toEqual(['give ETH_NET_0_1 broadcast,read'])
  })

  it('asks for the code rows alone when no permission is offered', async () => {
    const { deps, log, asked } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [] })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
    expect(asked.find((entry) => entry.title === 'site.example')?.spec.choices?.map((choice) => choice.id)).toEqual(['r0'])
    expect(log).not.toContain('give WEB3_SCORE_0_1 read')
  })

  it('gives a code group the person left on', async () => {
    const { deps, log } = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['r0'] } }, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [] })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 1 })
    expect(log).toContain('give WEB3_SCORE_0_1 read')
  })

  it('gives every code a row stands for when the person leaves the row on, for archived groups that read the same', async () => {
    const twice: PermissionsPart = { capabilities: [], declined: [], linkSchemes: [], codeGrants: [{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'WEB3_SCORE_0_2', groups: ['read'] }] }
    const sameWords = (code: string): PlanCode => ({ ...(REGISTRY.WEB3_SCORE_0_1 as PlanCode), code })
    const over = { ...withCodes(twice), permissionRows: async () => [], codeGrantPlan: () => ({ origin: ORIGIN, unasked: true, codes: [sameWords('WEB3_SCORE_0_1'), sameWords('WEB3_SCORE_0_2')] }), codeFactsOf: () => SCORE_FACTS }
    const left = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['r0'] } }, over)
    expect(await createImporter(left.deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 2 })
    expect(left.asked.find((entry) => entry.title === 'site.example')?.spec.choices?.map((choice) => choice.id)).toEqual(['r0'])
    expect(left.log.filter((entry) => entry.startsWith('give '))).toEqual(['give WEB3_SCORE_0_1 read', 'give WEB3_SCORE_0_2 read'])
    const off = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: [] } }, over)
    expect(await createImporter(off.deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
    expect(off.log.filter((entry) => entry.startsWith('give '))).toEqual([])
  })

  it('waits for the connections of the archived codes to be rated before it reads what answers them', async () => {
    let rated = false
    const refreshConnections = vi.fn(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); rated = true })
    const seen: boolean[] = []
    const { deps } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [], refreshConnections, codeFactsOf: (code) => { seen.push(rated); return FACTS[code] } })
    await createImporter(deps)(ORIGIN, null)
    expect(refreshConnections).toHaveBeenCalledWith(['WEB3_SCORE_0_1'])
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every(Boolean)).toBe(true)
  })

  it('rates nothing when every archived group is already granted', async () => {
    const held: PlanCode = { ...(REGISTRY['WEB3_SCORE_0_1'] as PlanCode), groups: [{ id: 'read', words: 'w', risk: 3, section: 'read', alreadyGranted: true }] }
    const refreshConnections = vi.fn(async () => {})
    const { deps } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [], refreshConnections, codeGrantPlan: () => ({ origin: ORIGIN, unasked: false, codes: [held] }) })
    await createImporter(deps)(ORIGIN, null)
    expect(refreshConnections).not.toHaveBeenCalled()
  })

  it('asks the person all the same when the connections cannot be rated', async () => {
    const { deps, log } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [], refreshConnections: async () => { throw new Error('down') } })
    await createImporter(deps)(ORIGIN, null)
    expect(log).toContain('ask site.example')
  })

  it('gives nothing, of any kind, on Not now or when a way out answers', async () => {
    for (const answer of [{ response: 1, clicked: true as const }, { response: 1 }]) {
      const { deps, log } = rig({ ...exportChoice, 'site.example': answer }, withCodes(both))
      expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
      expect(log.some((entry) => entry.startsWith('give ') || entry.startsWith('declined'))).toBe(false)
    }
  })

  it('gives no code group the person switched off, and none the question did not offer', async () => {
    const { deps, log } = rig({ ...exportChoice, 'site.example': { response: 0, clicked: true, chosen: ['r9', 'WEB3_SCORE_0_1', 'ETH_NET_0_1'] } }, withCodes(both))
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
    expect(log.some((entry) => entry.startsWith('give '))).toBe(false)
  })

  it('does not count a code grant the broker refused', async () => {
    const { deps } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [], giveCodeGrant: () => false })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0 })
  })

  it('lists a code this browser does not describe without a switch, and asks nothing when that is all there is', async () => {
    const widget: PermissionsPart = { capabilities: [], declined: [], linkSchemes: [], codeGrants: [{ code: 'WIDGET_0_1', groups: ['draw'] }] }
    const alone = rig(exportChoice, withCodes(widget))
    expect(await createImporter(alone.deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0, notes: [] })
    expect(alone.log).not.toContain('ask site.example')

    const among = rig(exportChoice, withCodes({ ...widget, codeGrants: [...widget.codeGrants ?? [], { code: 'WEB3_SCORE_0_1', groups: ['read'] }] }))
    await createImporter(among.deps)(ORIGIN, null)
    const spec = among.asked.find((entry) => entry.title === 'site.example')?.spec
    expect(spec?.choices?.map((choice) => choice.tag)).toEqual(['WEB3_SCORE_0_1'])
    expect(spec?.detail).toBe('WIDGET_0_1 · not described by this browser')
  })

  it('offers no group the site holds already', async () => {
    const held: PlanCode = { ...(REGISTRY['WEB3_SCORE_0_1'] as PlanCode), groups: [{ id: 'read', words: 'w', risk: 3, section: 'read', alreadyGranted: true }] }
    const { deps, log } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => [], codeGrantPlan: () => ({ origin: ORIGIN, unasked: false, codes: [held] }) })
    await createImporter(deps)(ORIGIN, null)
    expect(log).not.toContain('ask site.example')
  })

  it('asks about code grants only for a site registered this run, and says so', async () => {
    const { deps, log } = rig(exportChoice, { ...withCodes(SCORE_ARCHIVED), permissionRows: async () => undefined })
    expect(await createImporter(deps)(ORIGIN, null)).toMatchObject({ ok: true, permissions: 0, notes: ['permissions-not-registered'] })
    expect(log.some((entry) => entry.startsWith('plan') || entry.startsWith('give'))).toBe(false)
  })

  it('keeps to the rows a question can hold', async () => {
    const rows = Array.from({ length: 29 }, (_, index): PermissionRow => ({ ...FS_ROW, capability: `fs${String(index)}` as never }))
    const { deps, asked } = rig(exportChoice, { ...withCodes({ ...both, capabilities: rows.map((row) => ({ capability: row.capability, patterns: [] })) }), permissionRows: async () => rows })
    await createImporter(deps)(ORIGIN, null)
    const choices = asked.find((entry) => entry.title === 'site.example')?.spec.choices ?? []
    expect(choices).toHaveLength(30)
    expect(choices.map((choice) => choice.id).slice(-1)).toEqual(['r0'])
  })
})
