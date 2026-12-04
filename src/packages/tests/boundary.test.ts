// A built-in package is not core, and core reaches it through one file for each side: `main/index.ts` and `renderer/index.ts` of the package. This reads every file of
// src/ that is not a package's own, and every file of a package, and fails on an import that names more than that door, in either direction of the rule: core going
// into a package's inside, and a package going into another package. A test file may reach into a package, since it is there to exercise it. One file of src/packages/ is no
// package: the list of the packets the build pre-installs, which core imports and which imports every packet's door.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// test:changed reads src/

/** Reading every source file of src/ takes seconds on a machine under load. */
const WALK_TIMEOUT_MS = 30_000
const SRC = resolve(import.meta.dirname, '../..')
const PACKAGES = join(SRC, 'packages')
const IMPORT = /(?:^|[\s;{}(])(?:import|export)\s*(?:type\s+)?(?:[^'"`;]*?\s+from\s*)?(['"])(\.{1,2}\/[^'"\n]+)\1|\bimport\s*\(\s*(['"])(\.{1,2}\/[^'"\n]+)\3\s*\)/g

function sourcesIn (dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === 'node_modules' ? [] : sourcesIn(full)
    return /\.(?:ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : []
  })
}

/**
 * The one file of `src/packages/` that is no package and that core may import besides a door: the list of the packets the build pre-installs (`PREINSTALLED_PACKETS`), which names
 * each package once, by its door, so that no file of core does. Core reads it as core, so what it imports is held to the door rule too, and a package may not import it.
 */
const PACKET_LIST = 'preinstalled.js'
const PACKET_LIST_FILE = join(PACKAGES, 'preinstalled.ts')
const isCore = (file: string): boolean => insidePackage(file) === undefined || file === PACKET_LIST_FILE
const isPacketList = (each: { name: string, rest: string }): boolean => each.name === PACKET_LIST && each.rest === ''

/** The package a path is inside and the path inside it, or undefined for a path outside every package. */
function insidePackage (path: string): { name: string, rest: string } | undefined {
  const rel = relative(PACKAGES, path)
  if (rel.startsWith('..') || rel === '') return undefined
  const [name = '', ...rest] = rel.split(sep)
  return { name, rest: rest.join('/') }
}

/** Every relative import of `file` that resolves into src/packages/, as the package, the path inside it, and the specifier as written. */
function packageImports (file: string): Array<{ name: string, rest: string, specifier: string }> {
  const text = readFileSync(file, 'utf8')
  const found: Array<{ name: string, rest: string, specifier: string }> = []
  for (const match of text.matchAll(IMPORT)) {
    const specifier = match[2] ?? match[4] ?? ''
    const target = insidePackage(resolve(file, '..', specifier))
    if (target !== undefined) found.push({ ...target, specifier })
  }
  return found
}

const PAYMENTS = join(SRC, 'payments')

/**
 * The one place a package imports core's feature code and not its generic machinery: the THORChain package takes the THORNode client, its operators and quorum, and the THORChain asset
 * table, which the facilitator that swaps through THORChain uses as well, the Boltz package takes the Boltz client, which the facilitator that swaps through Boltz uses as well, and the wallet package's links row takes the invoice decoder and the amount formatter the payment sheet's Lightning route reads an invoice with. Each
 * file is named, and no other package imports anything of `src/payments/`.
 */
const PAYMENTS_EXCEPTION: Readonly<Record<string, readonly string[]>> = {
  boltz: ['clients/boltz.js'],
  wallet: ['bolt11.js', 'units.js'],
  thorchain: ['clients/thornode.js', 'clients/thornode-operators.js', 'clients/thornode-quorum.js', 'facilitators/thorchain-assets.js']
}

/** Every relative import of `file` that resolves into `folder`, as the path inside it and the specifier as written. */
function importsInto (file: string, folder: string): Array<{ rest: string, specifier: string }> {
  const found: Array<{ rest: string, specifier: string }> = []
  for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
    const specifier = match[2] ?? match[4] ?? ''
    const rest = relative(folder, resolve(file, '..', specifier))
    if (!rest.startsWith('..') && rest !== '') found.push({ rest: rest.split(sep).join('/'), specifier })
  }
  return found
}

const isDoor = (rest: string): boolean => /^(?:main|renderer)\/index\.js$/.test(rest)

describe('the boundary of the built-in packages', () => {
  const packages = readdirSync(PACKAGES, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'tests').map((entry) => entry.name)

  it('has a README in every package, which says what the package is', () => {
    expect(packages.length).toBeGreaterThan(0)
    for (const name of packages) expect(statSync(join(PACKAGES, name, 'README.md')).isFile(), name).toBe(true)
  })

  it('is reached by core through the main and renderer entry of a package and through nothing else of it', () => {
    const core = sourcesIn(SRC).filter(isCore)
    const deep = core.flatMap((file) => packageImports(file).filter((each) => !isDoor(each.rest) && !isPacketList(each)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`))
    expect(deep).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('names, in core, no package that does not exist', () => {
    const core = sourcesIn(SRC).filter(isCore)
    const unknown = core.flatMap((file) => packageImports(file).filter((each) => !packages.includes(each.name) && !isPacketList(each)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`))
    expect(unknown).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('has the list of packets as the one file of src/packages/ that is no package, and no package folder of that name', () => {
    expect(statSync(PACKET_LIST_FILE).isFile()).toBe(true)
    expect(packages).not.toContain(PACKET_LIST.replace(/\.js$/, ''))
    expect(readdirSync(PACKAGES, { withFileTypes: true }).filter((entry) => entry.isFile() && /\.(?:ts|tsx|mts)$/.test(entry.name)).map((entry) => entry.name)).toEqual(['preinstalled.ts'])
  })

  it('keeps one package out of another: each depends on core and on itself', () => {
    const crossing = packages.flatMap((name) => sourcesIn(join(PACKAGES, name)).flatMap((file) => packageImports(file).filter((each) => each.name !== name).map((each) => `${relative(SRC, file)} imports ${each.specifier}`)))
    expect(crossing).toEqual([])
  })

  it('keeps every package out of the payments code, but for the files the exception names', () => {
    const outside = packages.flatMap((name) => sourcesIn(join(PACKAGES, name)).flatMap((file) => importsInto(file, PAYMENTS).filter((each) => !(PAYMENTS_EXCEPTION[name] ?? []).includes(each.rest)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`)))
    expect(outside).toEqual([])
  })

  it('names in the exception only files that exist, so the exception cannot outlive what it was made for', () => {
    for (const [name, files] of Object.entries(PAYMENTS_EXCEPTION)) {
      expect(packages, name).toContain(name)
      for (const file of files) expect(statSync(join(PAYMENTS, file.replace(/\.js$/, '.ts'))).isFile(), file).toBe(true)
    }
  })
})
