// A folder added, listed and removed through the install runner over the integrations' own rig: the question the person is asked, what is written, why a try is
// refused and how the report is told, and what the card says of a folder as it changes under it.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { isUnpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { scoreSiteFiles } from '../../../../test/apps/integrations/score-site/site.mjs'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { SCORE_BASE } from '../../integrations/tests/install-rig.js'
import { UNPACKED_SOURCE_FACT } from '../unpacked-words.js'
import { arithmetic, calculatorFolder, nameOf, nodesAnswering, unpackedRig } from './unpacked-rig.js'
import type { UnpackedRig } from './unpacked-rig.js'

const rigs: UnpackedRig[] = []
const problems: NewProblem[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  problems.length = 0
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})
const start = (...args: Parameters<typeof unpackedRig>): UnpackedRig => {
  const made = unpackedRig(...args)
  rigs.push(made)
  setProblemNoter((problem) => { problems.push(problem); return 'note' })
  return made
}

const score = (): Record<string, string> => scoreSiteFiles({ scoreAddress: SCORE_BASE, feedUrl: 'ipfs://bafy', declare: ['score'] })
const rowsOf = (rig: UnpackedRig) => rig.made.integrations.entries().filter((entry) => !entry.builtIn)
const storeFile = (rig: UnpackedRig): string => join(rig.made.userData, 'integrations', 'unpacked.json')
const FAILED_TESTS = 'add answered 42, expected 43; multiply answered 42, expected 43'

/** A calculator folder whose component answers wrongly, added: the install runs its tests and refuses it. */
async function refusedCalculator (rig: UnpackedRig) {
  rig.put(calculatorFolder(new URL(rig.origin).hostname, true))
  return await rig.unpacked.add(rig.folder, undefined)
}

describe('a folder added as an integration', () => {
  it('is installed through the install question, which names the folder in place of a site and says nobody publishes it', async () => {
    const rig = start()
    rig.put(score())
    const result = await rig.unpacked.add(rig.folder, undefined)
    expect(result).toEqual({ outcome: 'loaded', origin: rig.origin, ids: [`${rig.origin}#score`], bundleHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) })
    expect(rig.made.asked).toHaveLength(1)
    const question = rig.made.asked[0]
    expect(question?.kind).toBe('consent')
    expect(question?.origin).toBe(`Unpacked from this computer: ${rig.folder}`)
    expect(question?.title).toBe(`Add "Site score" from the folder ${nameOf(rig.folder)} to your browser?`)
    expect(question?.message).toContain(`from the folder ${nameOf(rig.folder)}`)
    expect(question?.facts?.[0]).toBe(UNPACKED_SOURCE_FACT)
    expect(question?.facts).toContain('Web3 Score: Not rated')
    expect(question?.buttons).toEqual(['Cancel', 'Add to browser'])
  })

  it('writes the same row and record a site\'s install writes, under an origin no site can hold, with a publisher nobody can read', async () => {
    const rig = start()
    rig.put(score())
    await rig.unpacked.add(rig.folder, undefined)
    expect(isUnpackedOrigin(rig.origin)).toBe(true)
    expect(rowsOf(rig).map((row) => [row.id, row.origin, row.type, row.privateWindows])).toEqual([[`${rig.origin}#score`, rig.origin, 'web3-score', undefined]])
    const record = rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'score') ?? '')
    expect(record).toMatchObject({ origin: rig.origin, declarationId: 'score', publisher: { kind: 'unobservable' } })
    expect(record?.grants.map((grant) => grant.id)).toEqual(['web3-score'])
    expect(rig.made.ledger.granted(integrationPrincipal(rig.origin, 'score') ?? '').length).toBeGreaterThan(0)
  })

  it('records the folder, with the hash of the files loaded, in the file beside the registry\'s', async () => {
    const rig = start()
    rig.put(score())
    const result = await rig.unpacked.add(rig.folder, undefined)
    expect(JSON.parse(readFileSync(storeFile(rig), 'utf8'))).toEqual({ version: 1, folders: [{ origin: rig.origin, path: rig.folder, bundleHash: result.outcome === 'loaded' ? result.bundleHash : '', addedAt: 1234 }] })
  })

  it('is refused under an origin that is held for a folder at another path, with nothing asked and the record kept', async () => {
    const rig = start()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    rig.put(score())
    const held = JSON.stringify({ version: 1, folders: [{ origin: rig.origin, path: `${rig.folder}-first`, bundleHash: 'held', addedAt: 1 }] })
    mkdirSync(dirname(storeFile(rig)), { recursive: true })
    writeFileSync(storeFile(rig), held)

    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'refused', origin: rig.origin })
    expect(rowsOf(rig)).toEqual([])
    expect(readFileSync(storeFile(rig), 'utf8')).toBe(held)
  })

  it('writes the folder down for no folder that was not loaded: a refusal leaves no file', async () => {
    const rig = start()
    rig.put({ 'index.html': '<!doctype html>' })
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'refused', words: expect.stringContaining('Orivon cannot load this folder') })
    expect(existsSync(storeFile(rig))).toBe(false)
    expect(rowsOf(rig)).toEqual([])
  })

  it('is never loaded when the question is answered with Cancel, and says so', async () => {
    const rig = start()
    rig.put(score())
    rig.made.script.press = 0
    expect(await rig.unpacked.add(rig.folder, undefined)).toEqual({ outcome: 'cancelled', origin: rig.origin })
    expect(rowsOf(rig)).toEqual([])
    expect(existsSync(storeFile(rig))).toBe(false)
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'cancelled', words: 'Nothing was added.', at: 1234 })
  })

  it('is refused in a private session before anything is read, and nothing is written', async () => {
    const rig = start({ privateSession: true })
    rig.put(score())
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'refused', words: expect.stringContaining('private window') })
    expect(rig.made.asked).toEqual([])
    expect(existsSync(storeFile(rig))).toBe(false)
  })
})

describe('a folder whose files fail the install\'s checks', () => {
  it('is refused with the words the install gives, and the failed tests with their reasons as the detail', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const result = await refusedCalculator(rig)
    expect(result).toMatchObject({ outcome: 'refused', origin: rig.origin, words: 'Calculator node did not pass the tests for CALC_0_1@' + new URL(rig.origin).hostname + ': 2 of 3 failed.', detail: 'add answered 42, expected 43; multiply answered 42, expected 43' })
    expect(rig.made.asked).toEqual([])
    expect(rowsOf(rig)).toEqual([])
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBeUndefined()
  })

  it('is noted for the report, with fixed words, a code that names the refusal and the path only in the detail', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    expect(problems).toHaveLength(1)
    expect(problems[0]?.area).toBe('integration')
    expect(problems[0]?.code).toBe('unpacked-refused:conformance-failed')
    expect(problems[0]?.summary).toMatch(/^An unpacked integration was not loaded: Calculator node did not pass the tests/)
    expect(problems[0]?.summary).not.toContain(rig.folder)
    expect(problems[0]?.detail).toContain(rig.folder)
    expect(problems[0]?.detail).toContain('add answered 42, expected 43; multiply answered 42, expected 43')
  })

  it('is remembered with its detail, its time and the note made for the report', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'refused', detail: FAILED_TESTS, at: 1234, problem: 'note', bundleHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) })
  })

  it('loads once the files are right, as the same folder under the same origin', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    const result = await rig.unpacked.add(rig.folder, undefined)
    expect(result).toMatchObject({ outcome: 'loaded', origin: rig.origin, ids: [`${rig.origin}#calc-net-standard`, `${rig.origin}#calc-net`] })
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBe(result.outcome === 'loaded' ? result.bundleHash : undefined)
    expect(rig.made.asked[0]?.facts).toContain('Checked: 3 tests passed')
  })
})

describe('a folder whose first add was refused', () => {
  const NO_MANIFEST = 'Orivon cannot load this folder: the files hold no /.well-known/orivon.json.'

  it('has a card that says why, with no integration and the hash of the files tried, and nothing is written down', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    expect(await rig.unpacked.list()).toEqual([{
      origin: rig.origin,
      path: rig.folder,
      name: nameOf(rig.folder),
      bundleHash: rig.unpacked.lastOutcome(rig.origin)?.bundleHash,
      addedAt: 1234,
      integrations: [],
      state: { kind: 'refused', words: expect.stringContaining('did not pass the tests'), detail: FAILED_TESTS }
    }])
    expect(rig.unpacked.folders()).toEqual([{ origin: rig.origin, path: rig.folder }])
    expect(existsSync(storeFile(rig))).toBe(false)
    expect(rowsOf(rig)).toEqual([])
  })

  it('has a card with no hash when the files could not be hashed at all, and its last try carries the note', async () => {
    const rig = start()
    rig.put({ 'index.html': '<!doctype html>' })
    await rig.unpacked.add(rig.folder, undefined)
    const [card, ...others] = await rig.unpacked.list()
    expect(others).toEqual([])
    expect(card).toMatchObject({ origin: rig.origin, path: rig.folder, integrations: [], state: { kind: 'refused', words: NO_MANIFEST } })
    expect(card).not.toHaveProperty('bundleHash')
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'refused', words: NO_MANIFEST, problem: 'note' })
  })

  it('has no card when the folder cannot be resolved at all, as there is nothing to name it by', async () => {
    const rig = start()
    expect(await rig.unpacked.add(join(rig.folder, 'not-there'), undefined)).toMatchObject({ outcome: 'refused', origin: undefined })
    expect(await rig.unpacked.list()).toEqual([])
    expect(rig.unpacked.folders()).toEqual([])
  })

  it('has no card for a reload of an origin that was never tried', async () => {
    const rig = start()
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'refused', words: 'That folder is not in the list.' })
    expect(await rig.unpacked.list()).toEqual([])
  })

  it('is tried again by Reload from the path it kept, and written down only once it loads', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'refused', detail: FAILED_TESTS })
    expect(existsSync(storeFile(rig))).toBe(false)
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded', origin: rig.origin })
    const cards = await rig.unpacked.list()
    expect(cards.map((card) => [card.origin, card.state])).toEqual([[rig.origin, { kind: 'loaded', count: 2 }]])
    expect(JSON.parse(readFileSync(storeFile(rig), 'utf8')).folders).toHaveLength(1)
    expect(rig.unpacked.folders()).toEqual([{ origin: rig.origin, path: rig.folder }])
  })

  it('is forgotten by Remove, with its last try, and Remove writes no file for it', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    expect(await rig.unpacked.remove(rig.origin, undefined)).toEqual({ ok: true })
    expect(await rig.unpacked.list()).toEqual([])
    expect(rig.unpacked.folders()).toEqual([])
    expect(rig.unpacked.lastOutcome(rig.origin)).toBeUndefined()
    expect(existsSync(storeFile(rig))).toBe(false)
  })

  it('keeps one card when it is refused again, with the words of the latest try', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await refusedCalculator(rig)
    rig.put({ 'index.html': '<!doctype html>' })
    await rig.unpacked.add(rig.folder, undefined)
    expect((await rig.unpacked.list()).map((card) => card.state)).toEqual([{ kind: 'refused', words: NO_MANIFEST }])
  })
})

describe('what the card says of a folder', () => {
  async function loaded (): Promise<UnpackedRig> {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
    return rig
  }

  it('lists the folder with its hash, the id each integration is filed under and how many were loaded', async () => {
    const rig = await loaded()
    const [card] = await rig.unpacked.list()
    const hash = await rig.made.bundles.pinnedHash(rig.origin)
    expect(card).toMatchObject({ origin: rig.origin, path: rig.folder, name: nameOf(rig.folder), bundleHash: hash, state: { kind: 'loaded', count: 2 } })
    expect(card?.integrations.map((item) => item.declarationId)).toEqual(['calc-net-standard', 'calc-net'])
    expect(card?.integrations.map((item) => item.providerId)).toEqual(['calc-net-standard', 'calc-net'].map((declarationId) => integrationIdOf({ kind: 'pinned', bundleHash: hash ?? '', declarationId })))
    expect(card?.integrations[0]?.providerId).toMatch(/^integration:[0-9a-f]{64}#calc-net-standard$/)
  })

  it('says the folder changed once a file the manifest lists holds other bytes than the ones loaded', async () => {
    const rig = await loaded()
    writeFileSync(join(rig.folder, 'index.html'), '<!doctype html><title>changed</title>')
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
  })

  it('does not say changed for a file the manifest does not list', async () => {
    const rig = await loaded()
    writeFileSync(join(rig.folder, 'notes.txt'), 'nobody serves this')
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 2 })
  })

  it('says the folder is not found once it is gone, and the integrations still run from the pin', async () => {
    const rig = await loaded()
    rmSync(rig.folder, { recursive: true, force: true })
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'not-found' })
    expect(rowsOf(rig).length).toBeGreaterThan(0)
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBeDefined()
  })

  it('says why a folder cannot be read now', async () => {
    const rig = await loaded()
    rmSync(join(rig.folder, '.well-known', 'orivon.json'))
    expect((await rig.unpacked.list())[0]?.state).toMatchObject({ kind: 'refused', words: expect.stringContaining('the files hold no /.well-known/orivon.json') })
  })
})

describe('a folder removed', () => {
  it('takes every integration loaded from it, their records and the files they ran from, and forgets the folder', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    await rig.unpacked.add(rig.folder, undefined)
    const principal = integrationPrincipal(rig.origin, 'calc-net') ?? ''
    expect(rig.made.integrations.grants.get(principal)).toBeDefined()
    expect(await rig.unpacked.remove(rig.origin, undefined)).toEqual({ ok: true })
    expect(rowsOf(rig)).toEqual([])
    expect(rig.made.integrations.grants.get(principal)).toBeUndefined()
    expect(rig.made.ledger.granted(principal)).toEqual([])
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBeUndefined()
    expect(await rig.unpacked.list()).toEqual([])
    expect(rig.unpacked.lastOutcome(rig.origin)).toBeUndefined()
    expect(JSON.parse(readFileSync(storeFile(rig), 'utf8'))).toEqual({ version: 1, folders: [] })
  })

  it('leaves the folder in the list when the removal was refused, so it can be tried again', async () => {
    const rig = start()
    rig.put(score())
    await rig.unpacked.add(rig.folder, undefined)
    const put = vi.spyOn(rig.made.integrations, 'uninstall').mockReturnValue({ ok: false, reason: 'not-saved' })
    expect(await rig.unpacked.remove(rig.origin, undefined)).toMatchObject({ ok: false, reason: 'not-saved' })
    put.mockRestore()
    expect((await rig.unpacked.list()).map((card) => card.origin)).toEqual([rig.origin])
    expect(await rig.unpacked.remove(rig.origin, undefined)).toEqual({ ok: true })
  })

  it('is answered for a folder that is not in the list as nothing to remove', async () => {
    const rig = start()
    expect(await rig.unpacked.remove(rig.origin, undefined)).toEqual({ ok: true })
  })

  it('stops between two removals when the person withdrew it', async () => {
    const rig = start({ nodes: nodesAnswering(arithmetic) })
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    await rig.unpacked.add(rig.folder, undefined)
    const controller = new AbortController()
    controller.abort()
    expect(await rig.unpacked.remove(rig.origin, undefined, controller.signal)).toEqual({ ok: false, reason: 'withdrawn' })
    expect(rowsOf(rig).length).toBeGreaterThan(0)
  })
})
