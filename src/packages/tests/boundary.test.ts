// A built-in package is not core, and core reaches it through one file for each side: `main/index.ts` and `renderer/index.ts` of the package. This reads every file of
// src/ that is not a package's own, and every file of a package, and fails on an import that names more than that door, in either direction of the rule: core going
// into a package's inside, and a package going into another package. A test file may reach into a package, since it is there to exercise it. One file of src/packages/ is no
// package: the list of the packets the build pre-installs, which core imports and which imports every packet's door, or its listing where the door is tied to Electron;
// the other is the list of the apps Orivon Featured offers, which core imports and which imports nothing. One folder is no package either: the coin library,
// which every package may import and core's code never does. A test of core may only if it is on a list that only shrinks.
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
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === 'e2e' || entry.name === 'node_modules' ? [] : sourcesIn(full)
    return /\.(?:ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : []
  })
}

/** Every TypeScript file under `dir`, tests included. */
function filesIn (dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : filesIn(full)
    return /\.(?:ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : []
  })
}

/**
 * The one file of `src/packages/` that is no package and that core may import besides a door: the list of the packets the build pre-installs (`PREINSTALLED_PACKETS`), which names
 * each package once, by its door, so that no file of core does. Core reads it as core, so what it imports is held to the door rule too, and a package may not import it.
 */
const PACKET_LIST = 'preinstalled.js'
/** The other file of `src/packages/` that is no package: the apps Orivon Featured offers, plain data that core reads and that imports nothing. */
const FEATURED_LIST = 'featured-apps.js'
const FEATURED_LIST_FILE = join(PACKAGES, 'featured-apps.ts')
const PACKET_LIST_FILE = join(PACKAGES, 'preinstalled.ts')
const isCore = (file: string): boolean => insidePackage(file) === undefined || file === PACKET_LIST_FILE
const isListFile = (each: { name: string, rest: string }): boolean => (each.name === PACKET_LIST || each.name === FEATURED_LIST) && each.rest === ''
/** The second file the list of packets may import of a package: its listing, kept apart from a door tied to Electron. */
const LISTING = 'listing.js'
/**
 * The tests of core, and their helpers, that build the bytes they hand core with the coin library. This list only shrinks: a suite that records its bytes
 * (`test/support`), or moves beside the package it is about, leaves it.
 */
const TESTS_THAT_REACH_THE_LIBRARY: readonly string[] = [
  'main/integrations/tests/name-call-world.ts',
  'main/integrations/tests/wallet-code-checks.test.ts',
  'main/payments/executors/tests/bitcoin-held.test.ts',
  'main/payments/executors/tests/bitcoin-unresolved.test.ts',
  'main/payments/executors/tests/channel-rig.ts',
  'main/payments/executors/tests/coins-transfer.test.ts',
  'main/payments/executors/tests/crypto-port.test.ts',
  'main/payments/executors/tests/facilitator-channel-chain.test.ts',
  'main/payments/executors/tests/facilitator-channel.test.ts',
  'main/payments/executors/tests/later-step-fee.test.ts',
  'main/payments/executors/tests/let-go-places.test.ts',
  'main/payments/executors/tests/network-fee-payee.test.ts',
  'main/payments/executors/tests/numbered-transfer.test.ts',
  'main/payments/executors/tests/rig-signer.ts',
  'main/payments/executors/tests/rig.ts',
  'main/payments/tests/payments-subsystem.test.ts',
  'main/payments/tests/places-live.test.ts',
  'main/payments/tests/runner-dismiss-running.test.ts',
  'main/payments/tests/runner-held-steps.test.ts',
  'main/payments/tests/runner-sent-leg.test.ts',
  'main/payments/tests/site-nonces-rig.ts',
  'main/wallet/tests/bitcoin-fresh-address.test.ts',
  'main/wallet/tests/btc-crypto-fixture.test.ts',
  'main/wallet/tests/btc-package-support.ts',
  'main/wallet/tests/carried-addresses.test.ts',
  'main/wallet/tests/code-providers-btc.test.ts',
  'main/wallet/tests/code-providers-nostr.test.ts',
  'main/wallet/tests/code-providers-own-send.test.ts',
  'main/wallet/tests/code-providers-setup.test.ts',
  'main/wallet/tests/crypto-address-check.test.ts',
  'main/wallet/tests/crypto-money.test.ts',
  'main/wallet/tests/eth-crypto-fixture.test.ts',
  'main/wallet/tests/eth-package-support.ts',
  'main/wallet/tests/installed-cryptos.test.ts',
  'main/wallet/tests/integration-crypto.test.ts',
  'main/wallet/tests/nostr-crypto-fixture.test.ts',
  'main/wallet/tests/nostr-package-facts.test.ts',
  'main/wallet/tests/nostr-package-support.ts',
  'main/wallet/tests/sign-flow-answer.test.ts',
  'main/wallet/tests/sign-flow-request-fault.test.ts',
  'main/wallet/tests/sign-series.test.ts',
  'main/wallet/tests/wallet-fixture.ts',
  'wallet/tests/plain-data.test.ts'
]
/** The folder of src/packages/ that is a library of the packages and no package: it holds the codecs several of them need, since none may import another. Core never imports it. */
const LIBRARY = 'coin-lib'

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

const fromSrc = (file: string): string => relative(SRC, file).split(sep).join('/')

const reachesLibrary = (file: string): boolean => packageImports(file).some((each) => each.name === LIBRARY)

const PAYMENTS = join(SRC, 'payments')

/** The files of `src/payments/` a package may import: the invoice decoder, amounts and their types, the fee bounds and the bounded fetch a service's client is made with. */
const PAYMENTS_LIBRARY: readonly string[] = ['bolt11.js', 'units.js', 'types.js', 'bounded-fetch.js', 'fees.js']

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

/** Every import or re-export of `file` that the build keeps: a type-only one (`import type`, or a list of `type` names alone) is erased and not counted. */
function valueImports (file: string): Array<{ specifier: string }> {
  const found: Array<{ specifier: string }> = []
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/(?:^|[\s;])(?:import|export)\s+(?!type\s)([^'"`;]*?)\s*from\s*(['"])([^'"\n]+)\2|(?:^|[\s;])import\s*(['"])([^'"\n]+)\4/g)) {
    const names = (match[1] ?? '').trim()
    if (/^\{(?:\s*type\s+[\w$]+(?:\s+as\s+[\w$]+)?\s*,?)*\s*\}$/.test(names)) continue
    found.push({ specifier: match[3] ?? match[5] ?? '' })
  }
  return found
}

/** The source file a relative specifier names (`.js` written for `.ts`), or undefined for one that is not TypeScript (a JSON file). */
function sourceOf (path: string): string | undefined {
  for (const candidate of [path.replace(/\.js$/, '.ts'), path.replace(/\.js$/, '.tsx'), `${path}.ts`, join(path, 'index.ts')]) {
    try { if (statSync(candidate).isFile()) return candidate } catch { /* not this one */ }
  }
  return undefined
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
    const deep = core.flatMap((file) => packageImports(file).filter((each) => !isDoor(each.rest) && !isListFile(each) && !(file === PACKET_LIST_FILE && each.rest === LISTING)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`))
    expect(deep).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('keeps every value of `electron` out of what the list of packets imports, since the build reads the list in plain Node', () => {
    // electron.vite.config.ts bundles the list into the build's own config, where `electron` is the npm package and has no named export: a door tied to Electron
    // listed here breaks every build. The remedy is the package's `listing.ts`, which the door passes on.
    const reached = new Set<string>()
    const queue = [PACKET_LIST_FILE]
    const offenders: string[] = []
    while (queue.length > 0) {
      const file = queue.shift() ?? ''
      if (reached.has(file)) continue
      reached.add(file)
      for (const { specifier } of valueImports(file)) {
        if (specifier === 'electron' || specifier.startsWith('electron/')) offenders.push(`${relative(SRC, file)} imports a value of ${specifier}`)
        else if (specifier.startsWith('.')) { const target = sourceOf(resolve(file, '..', specifier)); if (target !== undefined) queue.push(target) }
      }
    }
    expect(reached.size).toBeGreaterThan(1)
    expect(offenders).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('names, in core, no package that does not exist', () => {
    const core = sourcesIn(SRC).filter(isCore)
    const unknown = core.flatMap((file) => packageImports(file).filter((each) => !packages.includes(each.name) && !isListFile(each)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`))
    expect(unknown).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('has the list of packets and the list of Featured apps as the only files of src/packages/ that are no package, and no package folder of those names', () => {
    expect(statSync(PACKET_LIST_FILE).isFile()).toBe(true)
    expect(statSync(FEATURED_LIST_FILE).isFile()).toBe(true)
    expect(packages).not.toContain(PACKET_LIST.replace(/\.js$/, ''))
    expect(packages).not.toContain(FEATURED_LIST.replace(/\.js$/, ''))
    expect(readdirSync(PACKAGES, { withFileTypes: true }).filter((entry) => entry.isFile() && /\.(?:ts|tsx|mts)$/.test(entry.name)).map((entry) => entry.name).sort()).toEqual(['featured-apps.ts', 'preinstalled.ts'])
  })

  it('keeps the list of Featured apps plain data: it imports nothing', () => {
    expect(valueImports(FEATURED_LIST_FILE)).toEqual([])
    expect(packageImports(FEATURED_LIST_FILE)).toEqual([])
  })

  it('keeps one package out of another: each depends on core and on itself', () => {
    const crossing = packages.flatMap((name) => sourcesIn(join(PACKAGES, name)).flatMap((file) => packageImports(file).filter((each) => each.name !== name && each.name !== LIBRARY).map((each) => `${relative(SRC, file)} imports ${each.specifier}`)))
    expect(crossing).toEqual([])
  })

  it('keeps the code of core out of the coin library, which only the packages import', () => {
    expect(statSync(join(PACKAGES, LIBRARY, 'README.md')).isFile()).toBe(true)
    const reaching = sourcesIn(SRC).filter(isCore).filter(reachesLibrary).map(fromSrc)
    expect(reaching).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('lets only the listed tests of core into the coin library, and lists none that no longer reaches it', () => {
    const code = new Set(sourcesIn(SRC))
    const reaching = filesIn(SRC).filter((file) => isCore(file) && !code.has(file) && reachesLibrary(file)).map(fromSrc)
    expect(reaching.sort()).toEqual([...TESTS_THAT_REACH_THE_LIBRARY].sort())
  }, WALK_TIMEOUT_MS)

  it('keeps every package out of the payments code, but for the library files', () => {
    const outside = packages.flatMap((name) => sourcesIn(join(PACKAGES, name)).flatMap((file) => importsInto(file, PAYMENTS).filter((each) => !PAYMENTS_LIBRARY.includes(each.rest)).map((each) => `${relative(SRC, file)} imports ${each.specifier}`)))
    expect(outside).toEqual([])
  })

  it('names in the library only files that exist, so the list cannot outlive what it was made for', () => {
    for (const file of PAYMENTS_LIBRARY) expect(statSync(join(PAYMENTS, file.replace(/\.js$/, '.ts'))).isFile(), file).toBe(true)
  })
})
