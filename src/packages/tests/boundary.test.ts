// A built-in package is not core, and core reaches it through one file for each side: `main/index.ts` and `renderer/index.ts` of the package. This reads every file of
// src/ that is not a package's own, and every file of a package, and fails on an import that names more than that door, in either direction of the rule: core going
// into a package's inside, and a package going into another package. A test file may reach into a package, since it is there to exercise it. One file of src/packages/ is no
// package: the list of the packets the build pre-installs, which core imports and which imports every packet's door, or its listing where the door is tied to Electron;
// the other is the list of the apps Orivon Featured offers, which core imports and which imports nothing.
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

const fromSrc = (file: string): string => relative(SRC, file).split(sep).join('/')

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

/**
 * The files of core that reach into the agent package, which has no door yet: what builds its files, installs its row, reads its facts and applies its rules.
 * Each file is named. The list may only shrink: a file that stops importing the agent leaves it, and no file is added.
 */
const CORE_IMPORTS_OF_THE_AGENT: readonly string[] = [
  'main/agent-floor/asker-words.ts',
  'main/agent-panel/folder-export-channel.ts',
  'main/agent-panel/folder-export.ts',
  'main/builtin-agent/assemble.ts',
  'main/builtin-agent/delete-data.ts',
  'main/builtin-agent/facts-seam.ts',
  'main/builtin-agent/facts.ts',
  'main/builtin-agent/first-run.ts',
  'main/builtin-agent/host-spec.ts',
  'main/builtin-agent/shown-origin.ts',
  'main/diagnostics/agent-hook.ts',
  'main/diagnostics/agent-task-text.ts',
  'main/diagnostics/builtin-agent-reading.ts',
  'main/diagnostics/report-domain.ts',
  'main/integrations/builtins/ai-agent.ts',
  'main/standards/asker-of.ts',
  'main/wallet/asking-place.ts'
]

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
    const deep = core.flatMap((file) => packageImports(file).filter((each) => !isDoor(each.rest) && !isListFile(each) && !(file === PACKET_LIST_FILE && each.rest === LISTING) && !(each.name === 'agent' && CORE_IMPORTS_OF_THE_AGENT.includes(fromSrc(file)))).map((each) => `${relative(SRC, file)} imports ${each.specifier}`))
    expect(deep).toEqual([])
  }, WALK_TIMEOUT_MS)

  it('names among the files that reach into the agent only files that still do', () => {
    const stale = CORE_IMPORTS_OF_THE_AGENT.filter((file) => !packageImports(join(SRC, file)).some((each) => each.name === 'agent'))
    expect(stale).toEqual([])
  })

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
