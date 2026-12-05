import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// test:changed reads src/wallet/ src/standards/decoders/hidden-characters.ts

const WALLET = resolve(import.meta.dirname, '../..')
const IMPORT = /(?:^|\n)\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*'([^']+)'|(?:^|\n)\s*import\s*'([^']+)'/g

function sources (directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : sources(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

const importsOf = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(IMPORT)].map((match) => match[1] ?? match[2] ?? '')

/** Every file `entry` reaches by relative imports, itself included. */
function reach (entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen
  seen.add(entry)
  for (const specifier of importsOf(entry)) {
    if (specifier.startsWith('.')) reach(resolve(entry, '..', specifier.replace(/\.js$/, '.ts')), seen)
  }
  return seen
}

const external = (files: Iterable<string>): string[] => [...files].flatMap((file) => importsOf(file).filter((specifier) => !specifier.startsWith('.')))
const inside = (file: string, folder: string): boolean => relative(WALLET, file).startsWith(`${folder}${sep}`)

describe('where the Ethereum code may import a coin library from', () => {
  const all = sources(WALLET)

  it('lets only the files of src/wallet/eth/ import viem', () => {
    const offenders = all.filter((file) => importsOf(file).some((specifier) => specifier === 'viem' || specifier.startsWith('viem/')))
    expect(offenders.filter((file) => !inside(file, 'eth')).map((file) => relative(WALLET, file))).toEqual([])
  })

  it('keeps the payload readers of the signer to the pinned noble packages, the key layer and themselves', () => {
    const payloads = all.filter((file) => inside(file, 'sign-payloads') && /\/eth[^/]*\.ts$/.test(file))
    expect(payloads.length).toBeGreaterThanOrEqual(4)
    for (const file of payloads) {
      for (const specifier of importsOf(file)) {
        expect(specifier.startsWith('./') || specifier.startsWith('../keys/') || specifier.startsWith('@noble/'), `${relative(WALLET, file)} imports ${specifier}`).toBe(true)
      }
    }
  })

  it('keeps everything the signer process reaches from the payload layer free of viem and of node', () => {
    const reached = reach(join(WALLET, 'sign-payloads/eth.ts'))
    expect(external(reached).filter((specifier) => specifier === 'viem' || specifier.startsWith('node:'))).toEqual([])
  })

  it('keeps the key layer out of everything the decoder and the Crypto of the main process reach', () => {
    for (const entry of ['eth/eth-decoder.ts', 'eth/eth-code.ts', 'eth/eth-answer.ts']) {
      const keyFiles = [...reach(join(WALLET, entry))].filter((file) => inside(file, 'keys')).map((file) => relative(WALLET, file))
      expect(keyFiles, entry).toEqual([])
    }
  })

  it('keeps the decoder, which the main process loads, to noble and to files it reaches', () => {
    const reached = reach(join(WALLET, 'eth/eth-decoder.ts'))
    expect(reached.size).toBeGreaterThan(8)
    expect(external(reached).filter((specifier) => !specifier.startsWith('@noble/'))).toEqual([])
  })

  it('keeps the call explainer and its ABI reader to noble and the address spelling', () => {
    const reached = reach(join(WALLET, 'eth/explained-call.ts'))
    expect([...reached].map((file) => relative(WALLET, file)).sort()).toEqual(['eth/abi-read.ts', 'eth/dns-name.ts', 'eth/explained-call.ts', 'sign-payloads/eth-address.ts'])
    expect(external(reached).filter((specifier) => !specifier.startsWith('@noble/'))).toEqual([])
  })
})
