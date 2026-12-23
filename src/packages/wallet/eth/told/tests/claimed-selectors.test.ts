import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseAbiItem, toFunctionSelector } from 'viem'
import type { AbiFunction } from 'viem'
import { describe, expect, it } from 'vitest'
import { selectorOf } from '../../../../coin-lib/eth/abi-read.js'
import { CLAIMED_SELECTORS, CLAIMED_SIGNATURES, PINNED_CONTRACTS, isClaimedSelector, isPinnedContract } from '../claimed-selectors.js'
import { ETHFS_CREATE_SIGNATURES, ETHFS_FACTORY, ETHFS_FILE_STORE } from '../../../../coin-lib/eth/decoders/ethfs.js'
import { DEPOSIT_SIGNATURES, THORCHAIN_ROUTERS } from '../../../../coin-lib/eth/decoders/thorchain-router.js'
import { EXECUTE, EXECUTE_WITH_DEADLINE } from '../../../../coin-lib/eth/decoders/universal-router-parse.js'
import { KNOWN_CALL_SIGNATURES } from '../../../../coin-lib/eth/eth-calldata.js'
import { PERMIT2 } from '../../../../coin-lib/eth/eth-known.js'
import { MULTICALL3 } from '../../../../coin-lib/eth/eth-token-calls.js'
import { PINNED_TOKENS } from '../../../../coin-lib/eth/tokens.js'
import { BTC_USD_FEED, ETH_USD_FEED } from '../../../../../packages/nodes/integration/chainlink.js'
import { UNISWAP_DEPLOYMENTS } from '../../../../coin-lib/eth/uniswap-contracts.js'

// The address scan reads all of src/, and the whole suite runs it there; test:changed brings it for the trees that hold a pinned address today.
// test:changed reads src/wallet/ src/packages/ethfs/integration/library/ src/packages/swarm/node-protocol/ src/main/payments/dev-fake-executor.ts src/packages/coin-lib/

const SRC = resolve(import.meta.dirname, '../../../../..')

/** The four-byte selectors of calls the standards and the wallet's own readers name, as published, never computed here. */
const PUBLISHED: ReadonlyArray<readonly [string, string]> = [
  ['transfer(address,uint256)', '0xa9059cbb'],
  ['approve(address,uint256)', '0x095ea7b3'],
  ['transferFrom(address,address,uint256)', '0x23b872dd'],
  ['setApprovalForAll(address,bool)', '0xa22cb465'],
  ['safeTransferFrom(address,address,uint256)', '0x42842e0e'],
  ['safeTransferFrom(address,address,uint256,bytes)', '0xb88d4fde'],
  ['safeTransferFrom(address,address,uint256,uint256,bytes)', '0xf242432a'],
  ['safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)', '0x2eb2c2d6'],
  ['multicall(bytes[])', '0xac9650d8'],
  ['aggregate3((address,bool,bytes)[])', '0x82ad56cb'],
  ['execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)', '0x6a761202'],
  ['upgradeTo(address)', '0x3659cfe6'],
  ['upgradeToAndCall(address,bytes)', '0x4f1ef286'],
  ['transferOwnership(address)', '0xf2fde38b'],
  ['renounceOwnership()', '0x715018a6'],
  ['grantRole(bytes32,address)', '0x2f2ff15d'],
  ['revokeRole(bytes32,address)', '0xd547741f']
]

describe('the selectors no declaration may claim', () => {
  it.each(PUBLISHED)('holds %s as %s', (signature, selector) => {
    expect(selectorOf(signature)).toBe(selector)
    expect(isClaimedSelector(selector)).toBe(true)
    expect(CLAIMED_SIGNATURES).toContain(signature)
  })

  it('is keyed by computed selector, in one spelling', () => {
    for (const selector of CLAIMED_SELECTORS) expect(selector).toMatch(/^0x[0-9a-f]{8}$/)
    expect(CLAIMED_SELECTORS.size).toBeGreaterThanOrEqual(PUBLISHED.length)
    for (const signature of CLAIMED_SIGNATURES) expect(isClaimedSelector(selectorOf(signature)), signature).toBe(true)
  })

  it('answers false for a selector it does not hold and for anything that is not a selector', () => {
    expect(isClaimedSelector('0x00000000')).toBe(false)
    for (const text of ['', '0x', 'a9059cbb', '0xa9059cb', '0xa9059cbb00', '0xA9059CBB ', 'transfer(address,uint256)', '0xg9059cbb']) expect(isClaimedSelector(text), text).toBe(false)
  })

  it('reads a selector written in upper case as the same selector', () => {
    expect(isClaimedSelector('0xA9059CBB')).toBe(true)
  })
})

describe('every reader of the browser is held', () => {
  it('holds each function the token reader matches', () => {
    expect(KNOWN_CALL_SIGNATURES.length).toBeGreaterThanOrEqual(8)
    for (const signature of KNOWN_CALL_SIGNATURES) expect(isClaimedSelector(selectorOf(signature)), signature).toBe(true)
  })

  it('leaves setContenthash to the declaration of a name system, since no reader of the wallet words it', () => {
    expect(isClaimedSelector(selectorOf('setContenthash(bytes32,bytes)'))).toBe(false)
    expect(isClaimedSelector(selectorOf('setContenthash(bytes,bytes)'))).toBe(false)
  })

  it("holds the Universal Router's two execute selectors", () => {
    expect(isClaimedSelector(EXECUTE)).toBe(true)
    expect(isClaimedSelector(EXECUTE_WITH_DEADLINE)).toBe(true)
    expect(selectorOf('execute(bytes,bytes[])')).toBe(EXECUTE)
    expect(selectorOf('execute(bytes,bytes[],uint256)')).toBe(EXECUTE_WITH_DEADLINE)
  })

  it("holds THORChain's two deposit functions", () => {
    expect(DEPOSIT_SIGNATURES).toHaveLength(2)
    for (const signature of DEPOSIT_SIGNATURES) expect(isClaimedSelector(selectorOf(signature)), signature).toBe(true)
  })

  it("holds EthFS's two file creations", () => {
    expect(ETHFS_CREATE_SIGNATURES).toHaveLength(2)
    for (const signature of ETHFS_CREATE_SIGNATURES) expect(isClaimedSelector(selectorOf(signature)), signature).toBe(true)
  })
})

/** A walk of the source tree reads thousands of files: seconds on a loaded machine, past vitest's default 5 s. */
const SCAN_MS = 30_000

/** The files of the wallet that decode or write a call, without their tests. */
function walletSources (directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === 'keys' ? [] : walletSources(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

const SIGNATURE_LITERAL = /(?<!toEventSelector\()'([A-Za-z_$][\w$]*\([A-Za-z0-9_,[\]()]*\))'/g
const ABI_FUNCTION = /'(function [^']+)'/g
const SELECTOR_LITERAL = /'(0x[0-9a-fA-F]{8})'/g

/** Every function a file of the wallet writes down: a canonical signature, a human-readable ABI line or a bare selector. */
function writtenSelectors (): Map<string, string> {
  const found = new Map<string, string>()
  for (const file of [...walletSources(join(SRC, 'wallet')), ...walletSources(join(SRC, 'packages', 'coin-lib'))]) {
    const text = readFileSync(file, 'utf8')
    const where = file.slice(SRC.length + 1)
    for (const [, signature] of text.matchAll(SIGNATURE_LITERAL)) found.set(selectorOf(signature as string), `${where}: ${signature}`)
    for (const [, line] of text.matchAll(ABI_FUNCTION)) found.set(toFunctionSelector(parseAbiItem(line as string) as unknown as AbiFunction), `${where}: ${line}`)
    for (const [, selector] of text.matchAll(SELECTOR_LITERAL)) found.set((selector as string).toLowerCase(), `${where}: ${selector}`)
  }
  return found
}

describe('a reader added later cannot be shadowed', () => {
  it('holds every function the wallet decodes or writes, found in its source', () => {
    const written = writtenSelectors()
    expect(written.size).toBeGreaterThanOrEqual(25)
    const missing = [...written].filter(([selector]) => !CLAIMED_SELECTORS.has(selector)).map(([selector, where]) => `${selector} ${where}`)
    expect(missing, 'a function a wallet reader matches or the wallet writes is not in CLAIMED_SIGNATURES, so a declaration could claim it').toEqual([])
  }, SCAN_MS)
})

const SENTINELS = ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002']
/** A literal that is no contract anyone is asked to trust: a development executor's made-up payee, and the account that publishes a pre-installed site (an account, never called). */
const NOT_A_PIN: ReadonlySet<string> = new Set(['0x2222222222222222222222222222222222222222', '0x0c8b0442753e888b6261bc94a02cefed4c56b90c', '0xf29100983e058b709f3d539b0c765937b804ac15', '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63', '0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41'])

function sourceFiles (directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    // A package's `e2e/` folder holds its specs and their fixtures, test code as `tests/` is.
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === 'e2e' || entry.name === 'node_modules' ? [] : sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.includes('test-helpers') ? [path] : []
  })
}

describe('the contracts the browser pins', () => {
  it('holds every contract the wallet tables pin, on any chain', () => {
    const pinned = [
      ...PINNED_TOKENS.map((token) => token.contract),
      ...UNISWAP_DEPLOYMENTS.flatMap((deployment) => [deployment.router, ...deployment.olderRouters, deployment.quoter]),
      ...THORCHAIN_ROUTERS.map((router) => router.contract),
      ETHFS_FILE_STORE, ETHFS_FACTORY, PERMIT2, MULTICALL3, ETH_USD_FEED.proxy, BTC_USD_FEED.proxy
    ]
    expect(pinned.length).toBeGreaterThanOrEqual(15)
    for (const address of pinned) expect(isPinnedContract(address), address).toBe(true)
  })

  it('compares an address in any case', () => {
    expect(isPinnedContract(PERMIT2)).toBe(true)
    expect(isPinnedContract(PERMIT2.toLowerCase())).toBe(true)
    expect(isPinnedContract(`0x${PERMIT2.slice(2).toUpperCase()}`)).toBe(true)
    expect(isPinnedContract(`0x${'ab'.repeat(20)}`)).toBe(false)
    expect(isPinnedContract('')).toBe(false)
  })

  it('names where each pin comes from and spells it in lower case, once', () => {
    const seen = new Set<string>()
    for (const pin of PINNED_CONTRACTS) {
      expect(pin.address).toMatch(/^0x[0-9a-f]{40}$/)
      expect(pin.what.length).toBeGreaterThan(3)
      expect(seen.has(pin.address), pin.address).toBe(false)
      seen.add(pin.address)
    }
  })

  it('holds the sentinels the router commands use and the zero address', () => {
    for (const address of [...SENTINELS, '0x0000000000000000000000000000000000000000']) expect(isPinnedContract(address), address).toBe(true)
  })

  it('holds every address written in the source, so a pin added later cannot be declared', () => {
    const missing: string[] = []
    let literals = 0
    for (const file of sourceFiles(SRC)) {
      for (const [address] of readFileSync(file, 'utf8').matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) {
        literals += 1
        if (!isPinnedContract(address) && !NOT_A_PIN.has(address.toLowerCase())) missing.push(`${address} in ${file.slice(SRC.length + 1)}`)
      }
    }
    expect(literals).toBeGreaterThan(20)
    expect(missing, 'an address the source pins is not in PINNED_CONTRACTS (src/packages/coin-lib/eth/claimed-selectors.ts), so a declaration could claim it').toEqual([])
  }, SCAN_MS)
})
