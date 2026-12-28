import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// test:changed reads src/wallet/ src/packages/coin-lib/

const WALLET = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const BTC = join(WALLET, 'btc')

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
  .map((entry) => join(dir, entry.name))

function importsOf (file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g), ...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '')
}

describe('what the Bitcoin folder imports', () => {
  it('reads its own files', () => {
    expect(sources(BTC).length).toBeGreaterThanOrEqual(10)
  })

  it('is its own files, the pinned noble and scure packages, the wallet types it implements and the table its decoder declares its warnings into, the one spelling of hidden characters, and for the conformance file alone the type its run calls it through and the key layer that derives the published vector\'s key', () => {
    const allowed = /^(?:@noble\/(?:curves|hashes)(?:\/[\w./-]+)?|@scure\/(?:base|btc-signer)|\.\/[\w-]+\.js|\.\.\/\.\.\/\.\.\/wallet\/(?:crypto|account|address-list|key-list|answer-verdict|reading-warnings)\.js|\.\.\/sign-payloads\/btc\.js|\.\.\/\.\.\/\.\.\/standards\/decoders\/hidden-characters\.js)$/
    // The file that presents the Crypto to the conformance run derives the key of the published vector, so it alone may reach the key layer and the run's own type.
    const conformanceOnly = /^(?:\.\.\/\.\.\/\.\.\/standards\/conformance\.js|\.\.\/keys\/(?:hd|mnemonic)\.js)$/
    for (const file of sources(BTC)) {
      for (const specifier of importsOf(file)) expect(allowed.test(specifier) || (file.endsWith(`${sep}conformance.ts`) && conformanceOnly.test(specifier)), `${relative(WALLET, file)} imports ${specifier}`).toBe(true)
    }
  })

  it('is what the signing handler may use of the folder, and the key layer for the one place a key is derived', () => {
    const allowed = /^(?:@scure\/(?:base|btc-signer)|\.\.\/keys\/secp256k1\.js|\.\.\/btc\/[\w-]+\.js|\.\.\/\.\.\/\.\.\/wallet\/account\.js)$/
    for (const specifier of importsOf(join(WALLET, 'sign-payloads', 'btc.ts'))) expect(specifier).toMatch(allowed)
  })
})
