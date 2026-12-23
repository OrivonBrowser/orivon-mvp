// A whole route against local chains: Bitcoin into Ether into the payee, on a Bitcoin regtest, the THORNode mock and anvil. The planner composes the
// route as the payment sheet does and the runner carries it leg by leg: the swap of the package over the browser's channel and executor, then a
// direct transfer. The network's part is played by the spec (it pays out through a stand-in at the pinned router's address once the deposit is
// mined). Opt-in and skipped, with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts src/packages/thorchain/e2e/e2e-pay-thorchain-route-devnets.test.ts
import { hexToBytes } from '@noble/hashes/utils.js'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EthTransaction } from '../../../main/payments/executors/ports.js'
import type { RigPorts as PaymentPorts } from '../../../main/payments/executors/tests/rig-nodes.js'
import { createPlaceLedger } from '../../../main/payments/executors/place-ledger.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { directExecutor, TRANSFER_ID, transferFacilitator } from '../../wallet/transfer/tests/transfer-facilitator.js'
import type { PaymentAsk } from '../../../payments/types.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { ANVIL_ACCOUNTS, skipReason, startAnvil } from '../../../../test/support/devnets/anvil.js'
import type { RunningAnvil } from '../../../../test/support/devnets/anvil.js'
import { startBitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import { startThorchainMock } from '../../../../test/support/devnets/thorchain-mock.js'
import type { ThorchainMock } from '../../../../test/support/devnets/thorchain-mock.js'
import { regtestKey, regtestWallet, untilFound } from '../../../../test/support/pay-route-bitcoin-support.js'
import type { RegtestWallet } from '../../../../test/support/pay-route-bitcoin-support.js'
import { confirmedRoute, ethereumReads, ethereumSigner, keptPayments, outcomeOf, plannedRoutes, routeRunner, rpcOver } from '../../../../test/support/pay-route-support.js'
import type { Rpc } from '../../../../test/support/pay-route-support.js'
import { hostSwap } from '../../../../test/support/pay-channel-support.js'
import { BTC_READ_CODE, ETH_READ_CODE, SWAP_DECLARATION, SWAP_DECLARATION_ID, THORCHAIN_ORIGIN, THORNODE_CODE } from '../integration/declaration.js'
import { createSwapRow } from '../integration/swap-row.js'
import { PINNED_ROUTER, realNode, routerCode, standInNetwork, thornodeCode, thornodeOver } from './pay-route-thorchain.test-helpers.js'

const DEVNETS = skipReason()
if (DEVNETS !== undefined) console.log(`[devnets] e2e-pay-thorchain-route-devnets is skipped: ${DEVNETS}`)

const ETH = ethereumAsset('mainnet', 'ETH')
const WEI = 10n ** 18n
const hexQuantity = (value: bigint): string => `0x${value.toString(16)}`
const signal = new AbortController().signal

/** The Ethereum read code over the node `rpc` speaks to. */
function ethereumCode (rpc: Rpc): Record<string, (...args: any[]) => Promise<unknown>> {
  return {
    chainId: async () => Number(await rpc('eth_chainId', [])),
    getCode: async (address: string) => hexToBytes(String(await rpc('eth_getCode', [address, 'latest'])).slice(2)),
    getTransactionReceipt: async (txid: string) => {
      const found = await rpc('eth_getTransactionReceipt', [txid]) as { transactionHash: string, status: string, logs: { address: string, topics: string[], data: string }[] } | null
      return found === null ? null : { transactionHash: found.transactionHash, status: Number(found.status), logs: found.logs.map((log) => ({ address: log.address, topics: log.topics, data: hexToBytes(log.data.slice(2)) })) }
    },
    getTransaction: async (txid: string) => await rpc('eth_getTransactionByHash', [txid])
  }
}

describe('Bitcoin into Ether into the payee: a Bitcoin regtest, a THORNode and an Ethereum chain', () => {
  const account = privateKeyToAccount(generatePrivateKey())
  const [, { address: vault }] = ANVIL_ACCOUNTS
  const vaultBitcoin = regtestKey(90).address
  let anvil: RunningAnvil | undefined
  let bitcoin: BitcoindEsplora | undefined
  let mock: ThorchainMock | undefined
  let wallet: RegtestWallet
  let rpc: Rpc

  beforeAll(async () => {
    if (DEVNETS !== undefined) return
    mock = await startThorchainMock()
    anvil = await startAnvil({ chainId: 1 })
    rpc = rpcOver(anvil.url)
    bitcoin = await startBitcoindEsplora()
    wallet = regtestWallet(bitcoin.api)
    await bitcoin.mine(101)
    await bitcoin.fund(wallet.address, 600_000)
    await bitcoin.mine(1)
    await rpc('anvil_setBalance', [account.address, hexQuantity(10n * WEI)])
    await rpc('anvil_setBalance', [PINNED_ROUTER, hexQuantity(10n * WEI)])
    await rpc('anvil_setCode', [PINNED_ROUTER, routerCode()])
  }, 600_000)
  afterAll(async () => {
    await mock?.close()
    await anvil?.close()
    await bitcoin?.stop()
  })

  it.skipIf(DEVNETS !== undefined)('pays the payee 0.1 Ether in two legs: THORChain swaps Bitcoin into Ether for the person\'s own address once the deposit is mined, then a direct transfer sends it on', async () => {
    const payee = privateKeyToAccount(generatePrivateKey()).address
    const reads = ethereumReads(rpc, account)
    const asked: EthTransaction[] = []
    const network = standInNetwork(rpc, vault)
    const node = network.node(thornodeOver((mock as ThorchainMock).urls, () => realNode(vaultBitcoin)))
    const code = async (address: string): Promise<Uint8Array> => hexToBytes(String(await rpc('eth_getCode', [address, 'latest'])).slice(2))
    const ports: PaymentPorts = {
      eth: reads.eth,
      btc: wallet.btc,
      sign: { ethereum: ethereumSigner(account, asked), bitcoin: wallet.signBitcoin, leafSpend: async () => { throw new Error('no leaf spend in this rig') } }
    }
    const nonces = createPlaceLedger()
    const swap = hostSwap({
      origin: THORCHAIN_ORIGIN,
      declarationId: SWAP_DECLARATION_ID,
      declaration: SWAP_DECLARATION,
      name: 'THORChain',
      row: createSwapRow({ refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }) }, { network: 'regtest' }),
      codes: { [THORNODE_CODE]: thornodeCode(node), [ETH_READ_CODE]: ethereumCode(rpc), [BTC_READ_CODE]: wallet.reads },
      ports,
      bitcoinKey: wallet.publicKey,
      nonces
    })
    const facilitators = [
      swap.facilitator,
      transferFacilitator({ payee: async () => 'payable', now: Date.now, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), bitcoinFeeRate: async () => null })
    ]
    const executors = {
      [swap.id]: swap.executor,
      [TRANSFER_ID]: directExecutor({ now: Date.now, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ports, nonces })
    }
    const ask: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.1' }] }
    // The second leg's gas is paid in Ether the person already holds, so the holding is the Bitcoin and the account's Ether.
    const routes = await plannedRoutes(ask, [{ asset: BITCOIN_ASSET, balance: 600_000n }, { asset: ETH, balance: 10n * WEI }], facilitators, [{ asset: BITCOIN_ASSET, decimals: 8 }, { asset: ETH, decimals: 18 }], async () => (await code(payee)).length > 0)
    const route = routes.find((candidate) => candidate.legs.length === 2)
    if (route === undefined) throw new Error(`the planner composed no route of two legs: ${JSON.stringify(routes.map((candidate) => candidate.legs.map((leg) => leg.facilitator)))}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[swap.id, 'swap', 'BTC', 'ETH'], [TRANSFER_ID, 'transfer', 'ETH', 'ETH']])
    const [first] = route.legs
    const routerHeld = await reads.ethBalance(PINNED_ROUTER)

    const { runner, logged, dir } = routeRunner({ executors, facilitators })
    const begun = runner.begin(await confirmedRoute(route, [account.address, payee], facilitators, ask, '0.1'))
    expect(begun.ok).toBe(true)
    // The deposit reaches the vault, a block mines it, and the network pays the person's own address from the router.
    const context = (): string => `The runner logged: ${logged.join(' | ')}`
    const deposit = await untilFound(async () => (await wallet.esplora.utxos(vaultBitcoin))[0], 'the deposit at the vault', context)
    await (bitcoin as BitcoindEsplora).mine(1)
    const payout = (first?.output ?? 0n) + 1_000n
    await network.payOut(account.address, deposit.txid, payout)
    expect(await outcomeOf(begun, logged)).toBe('paid')
    await runner.settled()

    const mined = readSignedBitcoinTransaction((await wallet.esplora.txHex(deposit.txid)) as Uint8Array)
    expect(BigInt(deposit.sats)).toBe(first?.input)
    expect(mined?.outputs.filter((output) => output.script[0] === 0x6a)).toHaveLength(1)
    expect(new TextDecoder().decode(mined?.outputs.find((output) => output.script[0] === 0x6a)?.script.subarray(2))).toMatch(new RegExp(`^=:ETH\\.ETH:${account.address}:\\d+$`, 'i'))
    expect(await reads.ethBalance(payee)).toBe(WEI / 10n)
    expect(routerHeld - await reads.ethBalance(PINNED_ROUTER)).toBe(payout)
    // The only signature for Ethereum is the second leg's: the first leg's deposit was Bitcoin.
    expect(asked.map((transaction) => [transaction.to.toLowerCase(), transaction.nonce])).toEqual([[payee.toLowerCase(), 0]])
    expect(begun.ok && await begun.txid).toMatch(/^0x[0-9a-f]{64}$/)
    expect(keptPayments(dir).payments).toEqual([])
    expect(logged).toEqual([])
  }, 480_000)
})
