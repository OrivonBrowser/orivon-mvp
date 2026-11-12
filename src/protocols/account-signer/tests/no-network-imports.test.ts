// The account signer holds seeds, so nothing it loads may reach a network. This walks what its entry resolves to,
// first inside src/ and then into the packages those files import, and fails on a network module, on `electron`, and
// on a package outside the few that sign. The main build leaves packages external, so a scan of src/ alone would never
// see what node_modules pulls in.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// test:changed reads src/protocols/account-signer/ src/wallet/ src/nostr/

const ROOT = resolve(import.meta.dirname, '../../../..')
const ENTRY = join(ROOT, 'src/protocols/account-signer/entry.ts')
/** The packages that sign, and `micro-packed`, the binary-format library `@scure/btc-signer` is written on. Anything else, `viem` first, fails. */
const ALLOWED_PACKAGE = /^(?:@noble\/[a-z0-9-]+|@scure\/[a-z0-9-]+|micro-packed)$/
const NETWORK = /^(?:node:)?(?:net|tls|http|https|http2|dgram|dns|dns\/promises|child_process|cluster|worker_threads|inspector(?:\/promises)?|_http_\w+|_tls_\w+|ws|undici|node-fetch)$|^electron(?:\/.*)?$/
/** What the seal itself loads to refuse the rest. */
const ALLOWED_BUILTIN = new Set(['node:module'])
const BUILTIN = /^node:|^(?:fs|path|os|crypto|util|stream|buffer|events|url|zlib|module|process|assert)(?:\/.*)?$/

const blankComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
const IMPORT = /(?:^|[\s;{}])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?(['"])([^'"\n]+)\2/g
const CALLED = /\b(?:require|import)\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g

/** Every module a file loads at run time: a type-only import is erased by the compiler and loads nothing. */
function specifiersOf (text: string): string[] {
  const code = blankComments(text)
  const found: string[] = []
  for (const match of code.matchAll(IMPORT)) if (match[1] === undefined) found.push(match[3] ?? '')
  for (const match of code.matchAll(CALLED)) found.push(match[2] ?? '')
  return found
}

const packageOf = (specifier: string): string => specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : (specifier.split('/')[0] ?? '')

function sourceGraph (): { files: string[], externals: Set<string> } {
  const files: string[] = []
  const externals = new Set<string>()
  const queue = [ENTRY]
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (files.includes(file)) continue
    files.push(file)
    for (const specifier of specifiersOf(readFileSync(file, 'utf8'))) {
      if (!specifier.startsWith('.')) { externals.add(specifier); continue }
      const target = join(dirname(file), specifier.replace(/\.js$/, '.ts'))
      if (target.endsWith('.json')) continue
      if (!existsSync(target)) throw new Error(`${file} imports ${specifier}, which is not a file`)
      queue.push(target)
    }
  }
  return { files, externals }
}

function packageDir (name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (dir === dirname(dir)) throw new Error(`${name} is not installed under ${from}`)
  }
}

function closure (names: Iterable<string>): Map<string, string> {
  const dirs = new Map<string, string>()
  const queue = [...names].map((name) => ({ name, from: ROOT }))
  while (queue.length > 0) {
    const { name, from } = queue.pop() as { name: string, from: string }
    const dir = packageDir(name, from)
    if (dirs.has(name) && dirs.get(name) === dir) continue
    dirs.set(name, dir)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }
    for (const dependency of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) queue.push({ name: dependency, from: dir })
  }
  return dirs
}

function scriptsIn (dir: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...scriptsIn(path))
    else if (/\.(?:[cm]?js)$/.test(name)) found.push(path)
  }
  return found
}

describe('the account signer has no way to a network', () => {
  const { files, externals } = sourceGraph()

  it('walks a graph that holds the code that signs', () => {
    const names = files.map((file) => file.slice(ROOT.length + 1))
    expect(names).toContain('src/protocols/account-signer/service.ts')
    expect(names).toContain('src/wallet/sign-payloads/handlers.ts')
    expect(names).toContain('src/wallet/sign-payloads/eth.ts')
    expect(names).toContain('src/wallet/nostr/nip44.ts')
    expect(names).toContain('src/wallet/sign-payloads/btc.ts')
    for (const specifier of ['@scure/btc-signer', '@scure/bip39', '@noble/ciphers/chacha', '@noble/curves/secp256k1', 'node:module']) expect(externals, specifier).toContain(specifier)
  })

  it('imports no network module, no electron and no signing library outside the pinned few', () => {
    const builtins = [...externals].filter((specifier) => BUILTIN.test(specifier))
    const packages = [...externals].filter((specifier) => !BUILTIN.test(specifier))
    expect(builtins.filter((specifier) => NETWORK.test(specifier))).toEqual([])
    expect(builtins.filter((specifier) => !ALLOWED_BUILTIN.has(specifier))).toEqual([])
    expect(packages.filter((specifier) => NETWORK.test(specifier))).toEqual([])
    expect([...new Set(packages.map(packageOf))].filter((name) => !ALLOWED_PACKAGE.test(name))).toEqual([])
  })

  it('runs the seal before anything else the entry imports', () => {
    expect(specifiersOf(readFileSync(ENTRY, 'utf8'))[0]).toBe('./sealed.js')
  })

  it('loads a source file only from the folders that may be there', () => {
    const outside = files.map((file) => file.slice(ROOT.length + 1))
      .filter((file) => !/^src\/(?:protocols\/account-signer|wallet|nostr|contracts)\//.test(file))
    expect(outside).toEqual([])
  })

  it('reaches no package outside the allowlist through the dependencies of those it imports', () => {
    const packages = [...externals].filter((specifier) => !BUILTIN.test(specifier)).map(packageOf)
    const names = [...closure(new Set(packages)).keys()]
    expect(names.length).toBeGreaterThan(5)
    expect(names.filter((name) => !ALLOWED_PACKAGE.test(name))).toEqual([])
  })

  it('has no package file that loads a network module', () => {
    const packages = [...externals].filter((specifier) => !BUILTIN.test(specifier)).map(packageOf)
    const offenders: string[] = []
    for (const dir of closure(new Set(packages)).values()) {
      for (const script of scriptsIn(dir)) {
        const hits = specifiersOf(readFileSync(script, 'utf8')).filter((specifier) => NETWORK.test(specifier))
        if (hits.length > 0) offenders.push(`${script.slice(ROOT.length + 1)}: ${hits.join(', ')}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('would catch viem: the test fails for a graph that includes it', () => {
    expect(ALLOWED_PACKAGE.test('viem')).toBe(false)
    expect(ALLOWED_PACKAGE.test('@noble/curves')).toBe(true)
    expect(ALLOWED_PACKAGE.test('@scure/btc-signer')).toBe(true)
    expect(NETWORK.test('node:https')).toBe(true)
    expect(NETWORK.test('dns/promises')).toBe(true)
    expect(specifiersOf('import { a } from \'node:net\'\nconst x = require("tls")\nimport type { T } from \'node:http\'\n// import \'dgram\'')).toEqual(['node:net', 'tls'])
  })
})
