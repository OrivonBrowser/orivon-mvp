import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PIN_FORMAT_KINDS as REPORTED_KINDS, PIN_FORMAT_REASONS as REPORTED_REASONS } from '../../../main/diagnostics/pin-format-hook.js'
import { PIN_FORMAT_KINDS, PIN_FORMAT_MARKER, PIN_FORMAT_REASONS, pinFormatReading, rewritePinFormat, translate, whenPinFormatSettled } from '../pin-format.js'
import { nodeLoaderStorageIn } from '../node-storage.js'
import { appRootDirectoryName } from '../storage.js'
import { manifestJson } from '../../tests/test-helpers.js'
import { parsePending } from '../../pending-consent.js'
import { parsePinRecord } from '../../../broker/policy/pin.js'

// What the one-time rewrite promises: every stored pin and pending consent in schema 1 becomes schema 2, in the apps' folders and the integrations' bundle store (and the earlier trees it keeps),
// all or none; a failure leaves every file as it was; a crash while committing is finished at the next start; once done it reads nothing; a write over the folders waits while it runs.

// A test's way to make the nth rename of a pin or a pending consent fail, as a disk that stops answering would: every other rename, the marker's included, goes through.
const renames = vi.hoisted(() => ({ failAt: 0, seen: 0 }))
vi.mock('../rename-over.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../rename-over.js')>()
  return {
    ...original,
    renameOver: async (from: string, to: string): Promise<void> => {
      if (renames.failAt > 0 && to.endsWith('.json') && !to.endsWith('pin-format.json')) {
        renames.seen += 1
        if (renames.seen === renames.failAt) throw Object.assign(new Error('EIO: the disk did not answer'), { code: 'EIO' })
      }
      await original.renameOver(from, to)
    }
  }
})

const IPFS_CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const SWARM_CID = `bah5acgza${'a'.repeat(52)}`
const HASH = `sha256:${'a'.repeat(64)}`
const LEAF = `sha256:${'b'.repeat(64)}`
const origin = (name: string): string => `https://${name}.example`

const pin1 = (name: string, content?: Record<string, unknown>): Record<string, unknown> => ({
  schema: 1,
  origin: origin(name),
  bundleHash: HASH,
  assets: [{ path: '/.well-known/orivon.json', leaf: LEAF }, { path: '/index.html', leaf: LEAF }],
  version: '1.0.0',
  pinnedAt: 1_700_000_000_000,
  ...(content === undefined ? {} : { content })
})
const named = (cid: string, via: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ cid, via, pointersVerified: true, ...extra })
const pending1 = (name: string, content?: Record<string, unknown>): Record<string, unknown> => ({ origin: origin(name), manifestBytes: Buffer.from(manifestJson()).toString('base64'), consentedAt: 1, ...(content === undefined ? {} : { content }) })

interface Profile { readonly apps: string, readonly bundles: string }

async function profile (): Promise<Profile> {
  const root = await mkdtemp(join(tmpdir(), 'orivon-pin-format-'))
  return { apps: join(root, 'apps'), bundles: join(root, 'integrations', 'bundles') }
}

async function put (path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value))
}

const appPin = (p: Profile, name: string): string => join(p.apps, appRootDirectoryName(origin(name)), 'pin.json')
const appPending = (p: Profile, name: string): string => join(p.apps, appRootDirectoryName(origin(name)), 'pending.json')
const bundlePin = (p: Profile, name: string): string => join(p.bundles, appRootDirectoryName(origin(name)), 'pin.json')
const keptPin = (p: Profile, name: string): string => join(p.bundles, appRootDirectoryName(origin(name)), 'kept', 'c'.repeat(64), 'pin.json')

const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
const marker = async (p: Profile): Promise<Record<string, unknown>> => await json(join(p.apps, PIN_FORMAT_MARKER))

async function everyFile (folder: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) found.push(...await everyFile(path))
    else found.push(path)
  }
  return found.sort()
}

async function snapshot (p: Profile): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all([...await everyFile(p.apps), ...await everyFile(p.bundles)].filter((path) => !path.endsWith(PIN_FORMAT_MARKER)).map(async (path) => [path, await readFile(path, 'utf8')] as const)))
}

const run = async (p: Profile, lines: string[] = []): ReturnType<typeof rewritePinFormat> => await rewritePinFormat({ apps: p.apps, bundles: p.bundles, now: () => 7, log: (line) => { lines.push(line) } })

/** The five kinds of file a profile holds in the earlier form: a plain pin, a pending consent, the bundle store's pin and one of its kept trees. */
async function fill (p: Profile): Promise<void> {
  await put(appPin(p, 'plain'), pin1('plain', named(IPFS_CID, 'ipfs', { record: 'ipfs' })))
  await put(appPin(p, 'key'), pin1('key', named(IPFS_CID, 'ipns-key')))
  await put(appPending(p, 'wait'), pending1('wait', named(IPFS_CID, 'dnslink', { pointersVerified: false })))
  await put(bundlePin(p, 'site'), pin1('site'))
  await put(keptPin(p, 'site'), pin1('site', named(IPFS_CID, 'ipfs')))
}

describe('the rewrite of the stored pins', () => {
  it('rewrites every pin, pending consent, bundle pin and kept tree to schema 2, once, and says so', async () => {
    const p = await profile()
    await fill(p)
    const lines: string[] = []
    const reading = await run(p, lines)
    expect(reading).toMatchObject({ state: 'done', attempts: 1, rewritten: 5 })
    for (const path of [appPin(p, 'plain'), appPin(p, 'key'), appPending(p, 'wait'), bundlePin(p, 'site'), keptPin(p, 'site')]) {
      expect(await json(path), path).toMatchObject({ schema: 2 })
    }
    expect(parsePinRecord(await json(appPin(p, 'plain')))).toMatchObject({ schema: 2, content: { identity: `cid:${IPFS_CID}`, type: 'ipfs', via: 'content', record: 'ipfs' } })
    expect(parsePinRecord(await json(appPin(p, 'key')))?.content).toMatchObject({ via: 'key' })
    expect(parsePending(await json(appPending(p, 'wait')))?.read.content).toMatchObject({ via: 'dnslink', pointersVerified: false })
    expect(await json(appPending(p, 'wait'))).toMatchObject({ consentedAt: 1 })
    expect(parsePinRecord(await json(bundlePin(p, 'site')))).toMatchObject({ schema: 2 })
    expect(await marker(p)).toMatchObject({ state: 'done', format: 2, attempts: 1, files: 5 })
    expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next')), 'no staged file is left').toEqual([])
    expect(lines.join('\n')).not.toMatch(/example|sha256|bafy/)
  })

  it('reads nothing once it is done: a schema 1 file written later is read and not rewritten', async () => {
    const p = await profile()
    await fill(p)
    await run(p)
    const later = pin1('later', named(IPFS_CID, 'ipfs'))
    await put(appPin(p, 'later'), later)
    const before = await snapshot(p)
    const again = await run(p)
    expect(again).toMatchObject({ state: 'done', rewritten: 0 })
    expect(await snapshot(p)).toEqual(before)
    expect(await json(appPin(p, 'later'))).toEqual(later)
    expect(parsePinRecord(await json(appPin(p, 'later')))).toMatchObject({ schema: 1, content: { type: 'ipfs' } })
  })

  it('leaves a profile with no apps done at once, and one that holds only schema 2 as it is', async () => {
    const empty = await profile()
    expect(await run(empty)).toMatchObject({ state: 'done', rewritten: 0 })
    expect(await marker(empty)).toMatchObject({ state: 'done', files: 0 })
    const current = await profile()
    const written = { ...pin1('now', { identity: `cid:${IPFS_CID}`, type: 'ipfs', via: 'content', pointersVerified: true }), schema: 2 }
    await put(appPin(current, 'now'), written)
    expect(await run(current)).toMatchObject({ state: 'done', rewritten: 0 })
    expect(await json(appPin(current, 'now'))).toEqual(written)
  })

  it('a content id that fits no form fails the run: a failure at the third of five files leaves all five as they were and no staged file', async () => {
    const p = await profile()
    await put(appPin(p, 'a'), pin1('a', named(IPFS_CID, 'ipfs')))
    await put(appPin(p, 'b'), pin1('b', named(IPFS_CID, 'ipns-key')))
    // A schema 1 pin took a content id of up to 201 characters, a form of a record type is bounded to 128 in all.
    await put(appPin(p, 'c'), pin1('c', named(`b${'a'.repeat(150)}`, 'ipfs')))
    await put(appPending(p, 'd'), pending1('d', named(IPFS_CID, 'ipfs')))
    await put(bundlePin(p, 'e'), pin1('e'))
    const before = await snapshot(p)
    const lines: string[] = []
    const reading = await run(p, lines)
    expect(reading).toMatchObject({ state: 'failed', attempts: 1, reason: 'unfit', rewritten: 0 })
    expect(await snapshot(p)).toEqual(before)
    expect(await marker(p)).toMatchObject({ state: 'failed', attempts: 1, reason: 'unfit' })
    expect(lines.join('\n')).toMatch(/did not finish \(unfit, attempt 1\)/)
    expect(lines.join('\n')).not.toMatch(/example|sha256|bafy|aaaa/)
    // The next start tries again, and counts the try; an app loads from the file as it was in the meantime.
    expect(await run(p)).toMatchObject({ state: 'failed', attempts: 2, reason: 'unfit' })
    expect(parsePinRecord(await json(appPin(p, 'c')))).toMatchObject({ schema: 1 })
  })

  describe('a file that fits no form', () => {
    const odd = named(`b${'a'.repeat(150)}`, 'ipfs')

    async function withUnfit (): Promise<Profile> {
      const p = await profile()
      await put(appPin(p, 'a'), pin1('a', named(IPFS_CID, 'ipfs')))
      await put(appPin(p, 'b'), pin1('b', named(IPFS_CID, 'ipns-key')))
      await put(appPending(p, 'c'), pending1('c', named(IPFS_CID, 'ipfs')))
      // A directory where a staged file would go: any write there fails and stops a run as `unwritable`, so a run that wrote before it had read every file could not end as `unfit`.
      for (const path of [appPin(p, 'a'), appPin(p, 'b'), appPending(p, 'c')]) await mkdir(path + '.next', { recursive: true })
      await put(appPin(p, 'g'), pin1('g', odd))
      await put(bundlePin(p, 'e'), pin1('e', odd))
      await put(keptPin(p, 'e'), pin1('e', odd))
      await put(keptPin(p, 'f'), pin1('f', odd))
      await put(appPending(p, 'h'), pending1('h', odd))
      return p
    }

    it('stops the run before any file is written, and says how many of each kind, in closed words', async () => {
      const p = await withUnfit()
      const before = await snapshot(p)
      const lines: string[] = []
      const reading = await run(p, lines)
      expect(reading).toMatchObject({ state: 'failed', attempts: 1, reason: 'unfit', rewritten: 0, unfit: { pin: 1, pending: 1, bundle: 1, kept: 2 } })
      expect(await snapshot(p)).toEqual(before)
      expect(await marker(p)).toMatchObject({ state: 'failed', reason: 'unfit' })
      expect(lines.join('\n')).toMatch(/by kind: pin 1, pending 1, bundle 1, kept 2/)
      expect(lines.join('\n')).not.toMatch(/example|sha256|bafy|aaaa/)
    })

    it('is read again at each start, which reads every file and writes none, until each such file is updated, installed again or removed', async () => {
      const p = await withUnfit()
      expect(await run(p)).toMatchObject({ state: 'failed', attempts: 1, reason: 'unfit' })
      const before = await snapshot(p)
      expect(await run(p)).toMatchObject({ state: 'failed', attempts: 2, reason: 'unfit', unfit: { pin: 1, pending: 1, bundle: 1, kept: 2 } })
      expect(await snapshot(p)).toEqual(before)
      // Each is made fit (updated or installed again) or removed; the blocking directories go, and the next start rewrites the rest.
      for (const path of [appPin(p, 'a'), appPin(p, 'b'), appPending(p, 'c')]) await rm(path + '.next', { recursive: true })
      await put(appPin(p, 'g'), pin1('g', named(IPFS_CID, 'ipfs')))
      await rm(join(p.bundles, appRootDirectoryName(origin('e'))), { recursive: true })
      await rm(join(p.bundles, appRootDirectoryName(origin('f'))), { recursive: true })
      await rm(appPending(p, 'h'))
      expect(await run(p)).toMatchObject({ state: 'done', attempts: 3, rewritten: 4 })
      expect(await marker(p)).toMatchObject({ state: 'done', attempts: 3, files: 4 })
    })
  })

  it('a failure after the files are staged and before the marker says they are being committed removes them, and the files are as they were', async () => {
    const p = await profile()
    await fill(p)
    // The marker cannot be written: its temporary file is a directory.
    await mkdir(join(p.apps, PIN_FORMAT_MARKER + '.tmp'), { recursive: true })
    const before = await snapshot(p)
    expect(await run(p)).toMatchObject({ state: 'failed', reason: 'other', rewritten: 0 })
    expect(await snapshot(p)).toEqual(before)
    expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next')), 'no staged file is left').toEqual([])
    await rm(join(p.apps, PIN_FORMAT_MARKER + '.tmp'), { recursive: true })
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 5 })
  })

  it('a rename that fails stops the run as `commit`, removes the files not yet renamed, and the next start renames the rest', async () => {
    const p = await profile()
    await fill(p)
    const everyPath = [appPin(p, 'plain'), appPin(p, 'key'), appPending(p, 'wait'), bundlePin(p, 'site'), keptPin(p, 'site')]
    renames.failAt = 3
    renames.seen = 0
    const reading = await run(p).finally(() => { renames.failAt = 0 })
    expect(reading).toMatchObject({ state: 'failed', attempts: 1, reason: 'commit', rewritten: 0 })
    expect(await marker(p)).toMatchObject({ state: 'failed', reason: 'commit' })
    expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next')), 'no staged file is left').toEqual([])
    const renamed = (await Promise.all(everyPath.map(async (path) => (await json(path))['schema']))).filter((schema) => schema === 2)
    expect(renamed, 'the two renames before the failure stay').toHaveLength(2)
    expect(await run(p)).toMatchObject({ state: 'done', attempts: 2, rewritten: 3 })
    for (const path of everyPath) expect(await json(path), path).toMatchObject({ schema: 2 })
  })

  it('a file that a write that began before the run changed while it staged stops the run, and the file keeps what that write left', async () => {
    const p = await profile()
    await fill(p)
    const late = { ...pin1('plain', named(IPFS_CID, 'ipfs')), schema: 2, version: '2.0.0' }
    const before = await snapshot(p)
    const lines: string[] = []
    const reading = await rewritePinFormat({ apps: p.apps, bundles: p.bundles, now: () => 7, log: (line) => { lines.push(line) }, afterStaging: async () => { await put(appPin(p, 'plain'), late) } })
    expect(reading).toMatchObject({ state: 'failed', reason: 'changed', rewritten: 0 })
    expect(await json(appPin(p, 'plain'))).toEqual(late)
    const after = await snapshot(p)
    expect(after).toEqual({ ...before, [appPin(p, 'plain')]: JSON.stringify(late) })
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 4 })
  })

  it('a file this build reads in no schema is left as it is, and the rest is rewritten', async () => {
    const p = await profile()
    await fill(p)
    await put(appPin(p, 'garbage'), '{not json')
    await put(appPin(p, 'later'), { ...pin1('later'), schema: 3 })
    await put(appPending(p, 'nobody'), { origin: 'nope' })
    const before = await snapshot(p)
    // The three files are counted, so a report can say how many were left: a file that is no record of this build is no failure.
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 5, skipped: 3 })
    const after = await snapshot(p)
    for (const path of [appPin(p, 'garbage'), appPin(p, 'later'), appPending(p, 'nobody')]) expect(after[path], path).toBe(before[path])
  })

  it('removes the staged files a crash while staging left, and rewrites after', async () => {
    const p = await profile()
    await fill(p)
    await put(appPin(p, 'plain') + '.next', '{"half":')
    await put(bundlePin(p, 'site') + '.next', 'whatever')
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 5 })
    expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next'))).toEqual([])
    expect(await json(appPin(p, 'plain'))).toMatchObject({ schema: 2 })
  })

  describe('a crash while committing is finished at the next start', () => {
    const staged = async (p: Profile): Promise<Record<string, string>> => {
      const paths = [appPin(p, 'plain'), appPin(p, 'key'), appPending(p, 'wait'), bundlePin(p, 'site'), keptPin(p, 'site')]
      const next: Record<string, string> = {}
      for (const path of paths) {
        const verdict = translate(path.endsWith('pending.json') ? 'pending' : 'pin', await readFile(path, 'utf8'))
        if (verdict.kind !== 'next') throw new Error('not a schema 1 file')
        next[path] = verdict.text
        await writeFile(path + '.next', verdict.text)
      }
      return next
    }

    for (const done of [0, 1, 3, 5]) {
      it(`after ${done} of 5 renames`, async () => {
        const p = await profile()
        await fill(p)
        const next = await staged(p)
        const paths = Object.keys(next)
        const { rename } = await import('node:fs/promises')
        for (const path of paths.slice(0, done)) await rename(path + '.next', path)
        await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 5 })
        expect(await run(p)).toMatchObject({ state: 'done', attempts: 2, rewritten: 5 })
        for (const path of paths) {
          expect(await readFile(path, 'utf8'), path).toBe(next[path])
          await expect(stat(path + '.next')).rejects.toThrow()
        }
        expect(await marker(p)).toMatchObject({ state: 'done', files: 5 })
      })
    }

    it('stages again a file that a settle or an update wrote between the crash and the restart, and never renames the older staged file over it', async () => {
      const p = await profile()
      await fill(p)
      const next = await staged(p)
      await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 5 })
      // A settle put another tree's pin (still schema 1) where the site's pin was; an update wrote the plain pin in the current form.
      const settled = pin1('settled', named(IPFS_CID, 'ipfs'))
      const updated = { ...pin1('plain'), schema: 2, version: '2.0.0' }
      await put(bundlePin(p, 'site'), settled)
      await put(appPin(p, 'plain'), updated)
      // The updated pin is not renamed over, so four files are rewritten of the five staged.
      expect(await run(p)).toMatchObject({ state: 'done', attempts: 2, rewritten: 4 })
      const again = translate('pin', JSON.stringify(settled))
      if (again.kind !== 'next') throw new Error('not a schema 1 file')
      expect(await readFile(bundlePin(p, 'site'), 'utf8'), 'the settled pin is rewritten from what the file holds now').toBe(again.text)
      expect(await readFile(appPin(p, 'plain'), 'utf8'), 'the updated pin is as the update wrote it').toBe(JSON.stringify(updated))
      for (const path of [appPin(p, 'key'), appPending(p, 'wait'), keptPin(p, 'site')]) expect(await readFile(path, 'utf8'), path).toBe(next[path])
      expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next')), 'no staged file is left').toEqual([])
    })

    it('never brings back the pin or the consent of an app deleted between the crash and the restart', async () => {
      const p = await profile()
      await fill(p)
      const next = await staged(p)
      await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 5 })
      await rm(appPending(p, 'wait'))
      await rm(join(p.apps, appRootDirectoryName(origin('plain'))), { recursive: true })
      expect(await run(p)).toMatchObject({ state: 'done', attempts: 2 })
      for (const path of [appPin(p, 'plain'), appPending(p, 'wait')]) {
        await expect(stat(path), path).rejects.toThrow()
        await expect(stat(path + '.next'), path).rejects.toThrow()
      }
      for (const path of [appPin(p, 'key'), bundlePin(p, 'site'), keptPin(p, 'site')]) expect(await readFile(path, 'utf8'), path).toBe(next[path])
    })

    it('counts what is not renamed: a file deleted in the meantime is no rewritten file', async () => {
      const p = await profile()
      await fill(p)
      await staged(p)
      await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 5 })
      await rm(appPending(p, 'wait'))
      expect(await run(p)).toMatchObject({ state: 'done', rewritten: 4 })
      expect(await marker(p)).toMatchObject({ state: 'done', files: 4 })
    })

    it('stops as `unfit` when a file written between the crash and the restart fits no form, leaves it as it is, and removes the staged files', async () => {
      const p = await profile()
      await fill(p)
      await staged(p)
      await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 5 })
      const odd = pin1('plain', named(`b${'a'.repeat(150)}`, 'ipfs'))
      await put(appPin(p, 'plain'), odd)
      expect(await run(p)).toMatchObject({ state: 'failed', reason: 'unfit', unfit: { pin: 1 } })
      expect(await json(appPin(p, 'plain'))).toEqual(odd)
      expect(await marker(p)).toMatchObject({ state: 'failed', reason: 'unfit' })
      expect((await everyFile(p.apps)).concat(await everyFile(p.bundles)).filter((path) => path.includes('.next')), 'no staged file is left').toEqual([])
    })

    it('drops a staged file that does not read as schema 2 and keeps the file it was for', async () => {
      const p = await profile()
      await fill(p)
      const before = await readFile(appPin(p, 'plain'), 'utf8')
      await put(appPin(p, 'plain') + '.next', '{"schema":2}')
      await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 1 })
      await run(p)
      expect(await readFile(appPin(p, 'plain'), 'utf8')).toBe(before)
      await expect(stat(appPin(p, 'plain') + '.next')).rejects.toThrow()
    })
  })

  it('a staged file in a folder that holds no pin is removed at the start, and is no failure', async () => {
    const p = await profile()
    await fill(p)
    await put(join(p.apps, 'ffffffffffffffff', 'pin.json.next'), '{}')
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 5 })
    await expect(stat(join(p.apps, 'ffffffffffffffff', 'pin.json.next'))).rejects.toThrow()
    await expect(stat(join(p.apps, 'ffffffffffffffff', 'pin.json'))).rejects.toThrow()
  })

  it('marks a pin of the Swarm kind as followed content, and no other: nothing is read from the network to tell a feed from a fixed address', async () => {
    const p = await profile()
    await put(appPin(p, 'swarm'), pin1('swarm', named(SWARM_CID, 'swarm', { record: 'bzz' })))
    await put(appPending(p, 'swarmwait'), pending1('swarmwait', named(SWARM_CID, 'swarm')))
    await put(appPin(p, 'ipfs'), pin1('ipfs', named(IPFS_CID, 'ipfs')))
    await put(appPin(p, 'dns'), pin1('dns', named(IPFS_CID, 'dnslink', { pointersVerified: false })))
    await put(appPin(p, 'fixed'), { ...pin1('fixed', { identity: `cid:${SWARM_CID}`, type: 'bzz', via: 'content', pointersVerified: true }), schema: 2 })
    expect(await run(p)).toMatchObject({ state: 'done', rewritten: 4 })
    expect((await json(appPin(p, 'swarm')))['content']).toMatchObject({ type: 'bzz', via: 'content', record: 'bzz', followed: true })
    expect(((await json(appPending(p, 'swarmwait')))['content'])).toMatchObject({ type: 'bzz', followed: true })
    expect((await json(appPin(p, 'ipfs')))['content']).not.toHaveProperty('followed')
    expect((await json(appPin(p, 'dns')))['content']).not.toHaveProperty('followed')
    // A pin already in the current form says what its install found; the rewrite does not touch it.
    expect((await json(appPin(p, 'fixed')))['content']).not.toHaveProperty('followed')
    expect(parsePinRecord(await json(appPin(p, 'swarm')))?.content?.followed).toBe(true)
  })

  it('makes every write of a pin or a pending consent over its folders wait while it runs', async () => {
    const p = await profile()
    await fill(p)
    const events: string[] = []
    const running = run(p).then((reading) => { events.push('rewrite ended'); return reading })
    const written = nodeLoaderStorageIn(p.apps).writePending(origin('late'), { ...pending1('late'), schema: 2 }).then(() => { events.push('write landed') })
    const bundleWait = whenPinFormatSettled(p.bundles).then(() => { events.push('bundle store free') })
    await Promise.all([running, written, bundleWait])
    expect(events[0]).toBe('rewrite ended')
    expect(events.sort()).toEqual(['bundle store free', 'rewrite ended', 'write landed'])
    expect(await json(appPending(p, 'late'))).toMatchObject({ schema: 2 })
    // Nothing waits when no rewrite runs.
    await whenPinFormatSettled(p.apps)
  })

  it('counts the files read in the earlier form, once for each file, and never states a path', async () => {
    const p = await profile()
    await put(appPin(p, 'plain'), pin1('plain', named(IPFS_CID, 'ipfs')))
    await put(appPending(p, 'wait'), pending1('wait'))
    const before = pinFormatReading().earlierRead
    const storage = nodeLoaderStorageIn(p.apps)
    await storage.readPin(origin('plain'))
    await storage.readPin(origin('plain'))
    await storage.readPending(origin('wait'))
    expect(pinFormatReading().earlierRead).toBe(before + 2)
    expect(JSON.stringify(pinFormatReading())).not.toMatch(/example|apps/)
    await run(p)
    await storage.readPin(origin('plain'))
    expect(pinFormatReading().earlierRead).toBe(before + 2)
  })

  it('is no record the listings read, and a start of an older build that lists the apps finds the same ones: the marker and a staged file are neither a pin nor a consent', async () => {
    const p = await profile()
    await put(appPin(p, 'plain'), pin1('plain', named(IPFS_CID, 'ipfs')))
    await put(appPending(p, 'wait'), pending1('wait'))
    const storage = nodeLoaderStorageIn(p.apps)
    const listed = async (): Promise<readonly string[][]> => [[...await storage.listPinnedOrigins()], [...await storage.listPendingOrigins()]]
    const before = await listed()
    expect(before).toEqual([[origin('plain')], [origin('wait')]])
    await put(join(p.apps, PIN_FORMAT_MARKER), { state: 'committing', format: 2, attempts: 1, at: 1, files: 2 })
    await put(appPin(p, 'plain') + '.next', '{"schema":2}')
    await put(appPending(p, 'wait') + '.next', '{"schema":2}')
    await put(join(p.apps, appRootDirectoryName(origin('only')), 'pin.json.next'), '{"schema":2}')
    expect(await listed()).toEqual(before)
  })

  it('names the reasons and the kinds of file a report may carry, the same as the report does', () => {
    expect([...PIN_FORMAT_REASONS]).toEqual([...REPORTED_REASONS])
    expect([...PIN_FORMAT_KINDS]).toEqual([...REPORTED_KINDS])
  })
})
