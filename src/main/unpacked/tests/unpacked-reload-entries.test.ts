// A folder reloaded after its manifest gained, lost or changed entries: a new entry is asked about as an add, an entry the folder dropped is removed once the person says so,
// an entry that did not change keeps what it was allowed, and the words of the try count what the folder holds and say what changed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { arithmetic, calculatorFolder, nameOf, nodesAnswering, unpackedRig } from './unpacked-rig.js'
import type { Files, UnpackedRig } from './unpacked-rig.js'

const rigs: UnpackedRig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

const KEEP = 0
const REMOVE = 1

function start (): UnpackedRig {
  const made = unpackedRig({ nodes: nodesAnswering(arithmetic) })
  rigs.push(made)
  setProblemNoter(() => 'note')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  return made
}

type Declaration = Record<string, unknown>

const engine: Declaration = { type: 'search', id: 'engine', name: 'Engine', url: 'https://engine.example/?q=%s' }
const OTHER = 'Other engine'

/** `files` with the manifest's integrations changed by `edit`; the standards the site lists go when `standards` is false. */
function withEntries (files: Files, edit: (integrations: Declaration[]) => Declaration[], standards = true): Files {
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: Declaration[], standards?: string[] }
  const { standards: listed, ...rest } = manifest
  return { ...files, '.well-known/orivon.json': JSON.stringify({ ...rest, ...(standards && listed !== undefined ? { standards: listed } : {}), integrations: edit(manifest.integrations) }) }
}

const host = (rig: UnpackedRig): string => new URL(rig.origin).hostname
/** The calculator's standard and node, and the search engine beside them. */
const everything = (rig: UnpackedRig): Files => withEntries(calculatorFolder(host(rig)), (integrations) => [...integrations, engine])
/** The calculator's standard and node alone. */
const calculator = (rig: UnpackedRig): Files => calculatorFolder(host(rig))
/** The search engine alone: the files stay, the manifest declares one entry that runs from none of them. */
const engineOnly = (rig: UnpackedRig): Files => withEntries(calculatorFolder(host(rig)), () => [engine], false)

const rowsOf = (rig: UnpackedRig) => rig.made.integrations.entries().filter((entry) => !entry.builtIn)
const idsOf = (rig: UnpackedRig): string[] => [...new Set(rowsOf(rig).map((row) => row.id))].sort()
const id = (rig: UnpackedRig, declaration: string): string => `${rig.origin}#${declaration}`
const titles = (rig: UnpackedRig): (string | undefined)[] => rig.made.asked.map((question) => question.title)

async function loaded (rig: UnpackedRig, files: Files): Promise<void> {
  rig.put(files)
  expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
  rig.made.asked.length = 0
}

describe('a folder that gained a standard and a node the entries it held did not need', () => {
  it('asks the install question for the two, adds them, keeps what the search engine was allowed, and counts all three', async () => {
    const rig = start()
    await loaded(rig, engineOnly(rig))
    const held = rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'engine') ?? '')
    expect(held).toBeDefined()
    rig.put(everything(rig))
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(titles(rig)).toEqual([`Add 2 integrations from the folder ${nameOf(rig.folder)} to your browser?`])
    expect(result).toMatchObject({ outcome: 'loaded', origin: rig.origin })
    expect(idsOf(rig)).toEqual([id(rig, 'calc-net'), id(rig, 'calc-net-standard'), id(rig, 'engine')].sort())
    expect(result.outcome === 'loaded' && [...result.ids].sort()).toEqual(idsOf(rig))
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'loaded', words: 'Loaded 3 integrations. Added Calculator node standard and Calculator node.', changes: 'Added Calculator node standard and Calculator node.' })
    expect(rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'engine') ?? '')).toEqual(held)
    expect(rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'calc-net') ?? '')?.conformance).toBeDefined()
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 3 })
  })

  it('asks nothing of the entries that did not change, and nothing the second time', async () => {
    const rig = start()
    await loaded(rig, engineOnly(rig))
    rig.put(everything(rig))
    await rig.unpacked.reload(rig.origin, undefined)
    rig.made.asked.length = 0
    expect(await rig.unpacked.reload(rig.origin, undefined)).toEqual({ outcome: 'unchanged', origin: rig.origin, words: 'Nothing changed since the last load' })
    expect(rig.made.asked).toEqual([])
  })

  it('is also what adding the same folder again does', async () => {
    const rig = start()
    await loaded(rig, engineOnly(rig))
    rig.put(everything(rig))
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(idsOf(rig)).toHaveLength(3)
  })
})

describe('a folder whose entries run from its files, and that gained one that does not', () => {
  it('moves the files of the entries it held with no question, then asks for the new one alone', async () => {
    const rig = start()
    await loaded(rig, calculator(rig))
    const before = await rig.made.bundles.pinnedHash(rig.origin)
    rig.put(everything(rig))
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(titles(rig)).toEqual([`Add "Engine" from the folder ${nameOf(rig.folder)} to your browser?`])
    expect(result).toMatchObject({ outcome: 'loaded' })
    expect(await rig.made.bundles.pinnedHash(rig.origin)).not.toBe(before)
    expect(rig.sleep).toHaveBeenCalledWith(integrationPrincipal(rig.origin, 'calc-net'))
    expect(idsOf(rig)).toHaveLength(3)
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ words: 'Loaded 3 integrations. Added Engine.' })
  })

  it('leaves the entry out and says so when the person closes the question, and adds it at the next reload', async () => {
    const rig = start()
    await loaded(rig, calculator(rig))
    rig.put(everything(rig))
    rig.made.script.press = KEEP
    const stopped = await rig.unpacked.reload(rig.origin, undefined)
    expect(stopped).toEqual({ outcome: 'cancelled', origin: rig.origin })
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'cancelled', words: 'The integrations already loaded were reloaded. Nothing was added.' })
    expect(idsOf(rig)).toEqual([id(rig, 'calc-net'), id(rig, 'calc-net-standard')].sort())
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
    rig.made.script.press = 1
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(idsOf(rig)).toHaveLength(3)
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 3 })
  })
})

describe('a folder that gained an entry the install refuses', () => {
  it('is refused before anything moves, with the install\'s words, and what runs stays as it was', async () => {
    const rig = start()
    await loaded(rig, calculator(rig))
    const before = await rig.made.bundles.pinnedHash(rig.origin)
    rig.put(withEntries(calculator(rig), (integrations) => [...integrations, { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.localhost'], entry: 'index.html' }]))
    const result = await rig.unpacked.reload(rig.origin, undefined)
    expect(result).toMatchObject({ outcome: 'refused', origin: rig.origin, words: expect.stringContaining('.localhost') })
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBe(before)
    expect(rig.made.asked).toEqual([])
    expect(rig.sleep).not.toHaveBeenCalled()
    expect(idsOf(rig)).toHaveLength(2)
  })
})

describe('a folder that dropped an entry', () => {
  it('asks whether to remove it, and removes it and what it was allowed when the person presses Remove', async () => {
    const rig = start()
    await loaded(rig, everything(rig))
    rig.put(calculator(rig))
    rig.made.script.press = REMOVE
    const result = await rig.unpacked.reload(rig.origin, undefined)
    const [question] = rig.made.asked
    expect(rig.made.asked).toHaveLength(1)
    expect(question).toMatchObject({
      kind: 'confirm',
      title: 'Remove Engine from your browser?',
      message: `The folder ${nameOf(rig.folder)} no longer declares Engine. Reloading removes it from your browser, and what it was allowed with it.`,
      buttons: ['Keep it', 'Remove'],
      cancelId: KEEP
    })
    expect(question?.origin).toBe(`Unpacked from this computer: ${rig.folder}`)
    expect(result).toMatchObject({ outcome: 'loaded' })
    expect(idsOf(rig)).toEqual([id(rig, 'calc-net'), id(rig, 'calc-net-standard')].sort())
    expect(rig.made.integrations.grants.get(integrationPrincipal(rig.origin, 'engine') ?? '')).toBeUndefined()
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'loaded', words: 'Loaded 2 integrations. Removed Engine.', changes: 'Removed Engine.' })
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 2 })
  })

  it('keeps it, changes nothing and says the card has changed when the person presses Keep it', async () => {
    const rig = start()
    await loaded(rig, everything(rig))
    const before = await rig.made.bundles.pinnedHash(rig.origin)
    rig.put(calculator(rig))
    rig.made.script.press = KEEP
    expect(await rig.unpacked.reload(rig.origin, undefined)).toEqual({ outcome: 'cancelled', origin: rig.origin })
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ kind: 'cancelled', words: 'The entries the folder no longer declares are kept.' })
    expect(idsOf(rig)).toHaveLength(3)
    expect(await rig.made.bundles.pinnedHash(rig.origin)).toBe(before)
    expect(rig.sleep).not.toHaveBeenCalled()
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'changed' })
  })

  it('names the entries when several went, and removes an entry that runs from the folder\'s files, which the update path alone would refuse', async () => {
    const rig = start()
    await loaded(rig, everything(rig))
    rig.put(engineOnly(rig))
    rig.made.script.press = REMOVE
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(rig.made.asked[0]).toMatchObject({ title: 'Remove 2 integrations from your browser?', buttons: ['Keep them', 'Remove'] })
    expect(rig.made.asked[0]?.message).toContain('no longer declares Calculator node standard and Calculator node. Reloading removes them from your browser')
    expect(idsOf(rig)).toEqual([id(rig, 'engine')])
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ words: 'Loaded 1 integration. Removed Calculator node standard and Calculator node.' })
    expect((await rig.unpacked.list())[0]?.state).toEqual({ kind: 'loaded', count: 1 })
  })
})

describe('a folder that dropped everything it held and declares others', () => {
  it('removes the old ones, installs the new ones and says both', async () => {
    const rig = start()
    await loaded(rig, calculator(rig))
    rig.put(engineOnly(rig))
    rig.made.script.press = REMOVE
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(titles(rig)).toEqual(['Remove 2 integrations from your browser?', `Add "Engine" from the folder ${nameOf(rig.folder)} to your browser?`])
    expect(idsOf(rig)).toEqual([id(rig, 'engine')])
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ words: 'Loaded 1 integration. Added Engine. Removed Calculator node standard and Calculator node.' })
  })
})

describe('a folder whose entry was renamed', () => {
  it('moves it with no question and says it was updated', async () => {
    const rig = start()
    await loaded(rig, everything(rig))
    rig.put(withEntries(calculatorFolder(host(rig)), (integrations) => [...integrations, { ...engine, name: OTHER }]))
    expect(await rig.unpacked.reload(rig.origin, undefined)).toMatchObject({ outcome: 'loaded' })
    expect(rig.made.asked).toEqual([])
    expect(rig.unpacked.lastOutcome(rig.origin)).toMatchObject({ words: `Loaded 3 integrations. Updated ${OTHER}.` })
    expect(rowsOf(rig).some((row) => row.name === OTHER)).toBe(true)
  })
})
