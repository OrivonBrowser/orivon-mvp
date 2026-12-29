// The Esplora client against a real chain: a Bitcoin regtest node with its explorer, in Docker. Opt-in and skipped, with the reason
// printed, unless ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md); it drives the durable client over Node's
// own fetch, so it needs no Electron build.
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts src/packages/nodes/e2e/e2e-btc-net-regtest.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createEsploraClient } from '../integration/esplora/client.js'
import type { EsploraClient } from '../integration/esplora/client.js'
import { skipReason } from '../../../../test/support/devnets/anvil.js'
import { startBitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-btc-net-regtest is skipped: ${SKIP}`)
let net: BitcoindEsplora
let esplora: EsploraClient

beforeAll(async () => {
  if (SKIP !== undefined) return
  net = await startBitcoindEsplora()
  esplora = createEsploraClient({ fetch: async (url, init) => await fetch(url, init), endpoints: [net.api] })
}, 240_000)

afterAll(async () => { await net?.stop() })

it.skipIf(SKIP !== undefined)('reads the coins, history, fees and height of a real chain and sends a transaction once', async () => {
  await net.mine(101)
  await net.seedFees()
  const address = await net.cli('getnewaddress', '', 'bech32')
  const txid = await net.fund(address, 50_000)
  await net.mine(1)

  expect(await esplora.tip()).toBeGreaterThanOrEqual(102)
  const coins = await esplora.utxos(address)
  expect(coins).toMatchObject([{ txid, sats: 50_000 }])
  expect((await esplora.addressTxs(address)).map((entry) => ({ txid: entry.txid, sats: entry.sats }))).toEqual([{ txid, sats: 50_000 }])
  const bytes = await esplora.txHex(txid)
  expect(bytes?.byteLength).toBeGreaterThan(60)
  expect(await esplora.tx(txid)).toMatchObject({ confirmed: true })
  expect((await esplora.feeEstimates()).fastest).toBeGreaterThanOrEqual(0)

  // A transaction the node already has is not a new one: the explorer refuses it, and that is `invalid`, not a second send.
  await expect(esplora.broadcast(bytes as Uint8Array)).rejects.toMatchObject({ failure: 'invalid' })
}, 240_000)
