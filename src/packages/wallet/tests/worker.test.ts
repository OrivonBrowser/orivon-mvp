// test:changed reads src/packages/wallet/ src/wallet/ scripts/build/bundles/page-script.ts src/packages/coin-lib/
import { secp256k1 } from '@noble/curves/secp256k1'
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { ethAddressFromKey } from '../../coin-lib/eth/eth-code.js'
import { conformanceKey } from '../../coin-lib/eth/conformance.js'
import table from '../../../standards/coins/nostr-0-1.vectors.json'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../tests/worker-realm.js'
import { packet } from '../packet.js'
import { BTC_HOST_SCRIPT_PATH, ETH_HOST_SCRIPT_PATH, LINKS_SCRIPT_PATH, NOSTR_HOST_SCRIPT_PATH } from '../integration/declaration.js'
import { BIP84, publicKeyAt } from '../../coin-lib/btc/tests/psbt-fixtures.js'

const run = async (path: string) => await runWorkerScript(packet.scripts[path] as string)

describe('the Cryptos and the payment links as Workers', () => {
  it('provides the rules of ETH_0_1 with no window, and spells the address of a key', async () => {
    const worker = await run(ETH_HOST_SCRIPT_PATH)
    expect([...worker.provided.keys()]).toEqual(['CRYPTO_RULES_0_2'])
    const publicKey = secp256k1.getPublicKey(conformanceKey(), true)
    await expect(worker.call('CRYPTO_RULES_0_2', 'addressFromKey', undefined, 'ETH_0_1', publicKey)).resolves.toBe(ethAddressFromKey(publicKey))
  }, BUILD_TIMEOUT_MS)

  it('provides the rules of BTC_0_1 with no window, and spells the address of a key', async () => {
    const worker = await run(BTC_HOST_SCRIPT_PATH)
    expect([...worker.provided.keys()]).toEqual(['CRYPTO_RULES_0_2'])
    const path = BIP84(0)
    await expect(worker.call('CRYPTO_RULES_0_2', 'addressFromKey', undefined, 'BTC_0_1', publicKeyAt(path), path, null)).resolves.toMatch(/^bc1q/)
  }, BUILD_TIMEOUT_MS)

  it('provides the rules of NOSTR_0_1 with no window, and spells the npub of a key', async () => {
    const worker = await run(NOSTR_HOST_SCRIPT_PATH)
    expect([...worker.provided.keys()]).toEqual(['CRYPTO_RULES_0_2'])
    const [first] = table.nip06
    await expect(worker.call('CRYPTO_RULES_0_2', 'addressFromKey', undefined, 'NOSTR_0_1', hexToBytes(first?.xOnlyPublicKey ?? ''), 'm/44\'/1237\'/0\'/0/0', null)).resolves.toBe(first?.npub)
  }, BUILD_TIMEOUT_MS)

  it('provides LINK_PAYMENT_0_1 with no window, and reads a payment link', async () => {
    const worker = await run(LINKS_SCRIPT_PATH)
    expect([...worker.provided.keys()]).toEqual(['LINK_PAYMENT_0_1'])
    await expect(worker.call('LINK_PAYMENT_0_1', 'read', undefined, 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001')).resolves.toMatchObject({ request: { amount: { value: '0.001', unit: 'BTC' } }, says: null })
  }, BUILD_TIMEOUT_MS)
})
