// A folder reloaded through the update path over the integrations' own rig: the files it moves to are checked as an install checks them, nothing is asked unless a
// grant widens, and a folder that fails its checks leaves what runs as it was.
import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { scoreSiteFiles } from '../../../../test/apps/integrations/score-site/site.mjs'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { SCORE_BASE } from '../../integrations/tests/install-rig.js'
import { UNPACKED_SOURCE_FACT } from '../../integrations/unpacked-words.js'
import { arithmetic, calculatorFolder, nameOf, nodesAnswering, unpackedRig } from './unpacked-rig.js'
import type { Files, UnpackedRig } from './unpacked-rig.js'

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
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  return made
}

const hostOf = (rig: UnpackedRig): string => new URL(rig.origin).hostname
const nodePrincipal = (rig: UnpackedRig): string => integrationPrincipal(rig.origin, 'calc-net') ?? ''
const rowsOf = (rig: UnpackedRig) => rig.made.integrations.entries().filter((entry) => !entry.builtIn)

/** What the calculator component answers now: a test turns it into a component that no longer does its sums. */
let answers: ConformanceInvoke = arithmetic

/** The calculator node's folder, loaded. */
async function loadedCalculator (): Promise<UnpackedRig> {
  answers = arithmetic
  const rig = start({ nodes: nodesAnswering(async (fn, args) => await answers(fn, args)) })
  rig.put(calculatorFolder(hostOf(rig)))
  expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
  rig.made.asked.length = 0
  return rig
}

/** The score fixture's search engine, with or without the right to run while the browser runs. */
function searchFolder (background: boolean): Files {
  const files = scoreSiteFiles({ scoreAddress: SCORE_BASE, feedUrl: 'ipfs://bafy', declare: ['search'] })
  const manifest = JSON.parse(files['.well-known/orivon.json'] ?? '{}') as { integrations: Record<string, unknown>[] }
  const integrations = manifest.integrations.map(({ background: _background, ...rest }) => background ? { ...rest, background: true } : rest)
  return { ...files, '.well-known/orivon.json': JSON.stringify({ ...manifest, integrations }) }
}

describe('a folder reloaded as it was loaded', () => {
  it('answers that nothing changed, and stops no host and asks nothing', async () => {
    const rig = await loadedCalculator()
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(result).toEqual({ outcome: 'unchanged', origin: rig.origin, words: 'Nothing changed since the last load' })
    expect(rig.made.asked).toEqual([])
    expect(rig.sleep).not.toHaveBeenCalled()
    expect(rig.relaunch).not.toHaveBeenCalled()
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'unchanged', words: 'Nothing changed since the last load' })
  })

  it('is also what adding the same folder again does', async () => {
    const rig = await loadedCalculator()
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'unchanged' })
    expect(rig.made.asked).toEqual([])
    expect(rowsOf(rig).length).toBeGreaterThan(0)
  })

  it('is no change for a file the manifest does not list', async () => {
    const rig = await loadedCalculator()
    rig.put({ ...calculatorFolder(hostOf(rig)), 'notes.txt': 'nobody serves this' })
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'unchanged' })
  })
})

describe('a folder whose integrations run none of its files, edited in a file the manifest lists', () => {
  const folder = (words: string): Files => ({ ...scoreSiteFiles({ scoreAddress: SCORE_BASE, feedUrl: 'ipfs://bafy', declare: ['score'] }), 'index.html': `<!doctype html><title>${words}</title>` })

  it('is as loaded once a reload found nothing to move, so the card never says both changed and nothing changed, and is changed again by the next edit', async () => {
    const rig = start()
    rig.put(folder('first'))
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
    rig.put(folder('second'))
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'unchanged' })
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 1 })
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'unchanged' })
    rig.put(folder('third'))
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
  })
})

describe('a folder reloaded after a change of code alone', () => {
  const edited = (rig: UnpackedRig): Files => ({ ...calculatorFolder(hostOf(rig)), 'index.html': new TextEncoder().encode('<!doctype html><title>edited</title>') })

  it('moves the pinned files to the new ones with no question, and starts the hosts again', async () => {
    const rig = await loadedCalculator()
    const before = await rig.made.bundles.pinnedHash(rig.origin)
    rig.put(edited(rig))
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(result).toMatchObject({ outcome: 'loaded', origin: rig.origin, ids: [`${rig.origin}#calc-net-standard`, `${rig.origin}#calc-net`] })
    const after = await rig.made.bundles.pinnedHash(rig.origin)
    expect(after).toBeDefined()
    expect(after).not.toBe(before)
    expect(result.outcome === 'loaded' && result.bundleHash).toBe(after)
    expect(rig.made.integrations.grants.get(nodePrincipal(rig))?.bundleHash).toBe(after)
    expect(rig.made.asked).toEqual([])
    expect(rig.sleep).toHaveBeenCalledWith(nodePrincipal(rig))
    expect(rig.relaunch).toHaveBeenCalled()
  })

  it('writes the new hash down, so the card says the folder is as loaded and the next reload has nothing to move', async () => {
    const rig = await loadedCalculator()
    rig.put(edited(rig))
    await rig.unpacked.reload(rig.origin, undefined)
    const [card] = await rig.unpacked.list()
    expect(card).toMatchObject({ bundleHash: await rig.made.bundles.pinnedHash(rig.origin), state: { kind: 'loaded', count: 2 } })
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'unchanged' })
  })

  it('checks the node again over the new files', async () => {
    const rig = await loadedCalculator()
    rig.put(edited(rig))
    const before = rig.made.integrations.grants.get(nodePrincipal(rig))?.conformance
    await rig.unpacked.reload(rig.origin, undefined)
    expect(rig.made.integrations.grants.get(nodePrincipal(rig))?.conformance).toMatchObject({ passed: before?.passed, ran: before?.ran })
  })
})

describe('a folder reloaded after a declaration widened', () => {
  async function loadedSearch (): Promise<UnpackedRig> {
    const rig = start()
    rig.put(searchFolder(false))
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
    rig.made.asked.length = 0
    rig.put(searchFolder(true))
    return rig
  }

  it('asks the update question, naming the folder and saying nobody publishes it, and moves on Update', async () => {
    const rig = await loadedSearch()
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(result).toMatchObject({ outcome: 'loaded', ids: [`${rig.origin}#search`] })
    expect(rig.made.asked).toHaveLength(1)
    const question = rig.made.asked[0]
    expect(question?.origin).toBe(`Unpacked from this computer: ${rig.folder}`)
    expect(question?.title).toBe(`Update "Site search" from the folder ${nameOf(rig.folder)}?`)
    expect(question?.message).toBe(`Site search from the folder ${nameOf(rig.folder)} has a new version that asks for more.`)
    expect(question?.facts?.[0]).toBe(UNPACKED_SOURCE_FACT)
    expect(question?.buttons).toEqual(['Keep the old version', 'Update'])
    expect(rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'search') ?? '')?.grants.map((grant) => grant.id)).toContain('background')
  })

  it('changes nothing on Keep the old version, and never records a version as kept', async () => {
    const rig = await loadedSearch()
    const keep = vi.spyOn(rig.kept, 'keep')
    rig.made.script.press = 0
    expect(await rig.unpacked.reload(rig.origin, undefined)).toEqual({ outcome: 'cancelled', origin: rig.origin })
    expect(keep).not.toHaveBeenCalled()
    expect(rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'search') ?? '')?.grants.map((grant) => grant.id)).not.toContain('background')
    expect(rig.sleep).not.toHaveBeenCalled()
    rig.made.script.press = 1
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
  })
})

describe('a folder reloaded over files that fail the install\'s checks', () => {
  const failing = async (): Promise<number> => await Promise.resolve(0)
  const FAILING_DETAIL = 'add answered 0, expected 42; multiply answered 0, expected 42; divide answered, expected invalid'

  it('is refused with the detail, and what runs, its pin and its records stay as they were', async () => {
    const rig = await loadedCalculator()
    const before = await rig.made.bundles.pinnedHash(rig.origin)
    rig.put({ ...calculatorFolder(hostOf(rig)), 'index.html': new TextEncoder().encode('<!doctype html><title>edited</title>') })
    answers = failing
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(result).toMatchObject({ outcome: 'refused', origin: rig.origin, detail: FAILING_DETAIL })
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBe(before)
    expect(rig.made.integrations.grants.get(nodePrincipal(rig))?.bundleHash).toBe(before)
    expect(rig.relaunch).toHaveBeenCalled()
    expect(problems.map((problem) => problem.code)).toEqual(['unpacked-refused:conformance-failed'])
  })

  it('shows the refusal on the card while the folder is as it was refused, and the change once it is edited', async () => {
    const rig = await loadedCalculator()
    const edited = (words: string): Files => ({ ...calculatorFolder(hostOf(rig)), 'index.html': new TextEncoder().encode(`<!doctype html><title>${words}</title>`) })
    rig.put(edited('first'))
    answers = failing
    await rig.unpacked.reload(rig.origin, undefined)
    expect((await rig.unpacked.list())[0]?.state).toMatchObject({ kind: 'refused', detail: FAILING_DETAIL })
    rig.put(edited('second'))
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
    answers = arithmetic
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 2 })
  })
})

describe('a folder that cannot be reloaded', () => {
  it('is refused when it is not in the list', async () => {
    const rig = start()
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'refused', words: 'That folder is not in the list.' })
  })

  it('is refused, with the reason, once the folder is gone', async () => {
    const rig = await loadedCalculator()
    rmSync(rig.folder, { recursive: true, force: true })
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'refused', words: 'Orivon cannot load this folder: the folder is not there.' })
    expect(rowsOf(rig).length).toBeGreaterThan(0)
  })

  it('is loaded afresh when its integrations were removed some other way: the install question is asked again', async () => {
    const rig = await loadedCalculator()
    for (const id of [`${rig.origin}#calc-net`, `${rig.origin}#calc-net-standard`]) rig.made.integrations.uninstall(id)
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(rig.made.asked.map((question) => question.title)).toEqual([`Add 2 integrations from the folder ${nameOf(rig.folder)} to your browser?`])
  })
})
