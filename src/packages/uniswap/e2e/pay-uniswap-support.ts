// The swap of the package as the browser hosts it, over a node of a fork of Ethereum mainnet: the Ethereum code its page reads the chain by is
// that node, and every answer is taken as proven, since the spec trusts the devnet it started.
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex as viemHex } from 'viem'
import type { PlaceLedger } from '../../../main/payments/executors/place-ledger.js'
import type { RigPorts as PaymentPorts } from '../../../main/payments/executors/tests/rig-nodes.js'
import { hostSwap } from '../../../../test/support/pay-channel-support.js'
import type { HostedSwap } from '../../../../test/support/pay-channel-support.js'
import type { Rpc } from '../../../../test/support/pay-route-support.js'
import { ETHEREUM_CODE, SWAP_DECLARATION, SWAP_DECLARATION_ID, UNISWAP_ORIGIN } from '../integration/declaration.js'
import { createSwapRow } from '../integration/swap-row.js'

export function hostUniswap (rpc: Rpc, ports: PaymentPorts, nonces: PlaceLedger): HostedSwap {
  return hostSwap({
    origin: UNISWAP_ORIGIN,
    declarationId: SWAP_DECLARATION_ID,
    declaration: SWAP_DECLARATION,
    name: 'Uniswap',
    row: createSwapRow({ refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }) }),
    codes: {
      [ETHEREUM_CODE]: {
        chainId: async () => Number(await rpc('eth_chainId', [])),
        call: async ({ to, data }: { to: string, data: Uint8Array }) => ({ data: hexToBytes(String(await rpc('eth_call', [{ to, data: viemHex(data) }, 'latest'])).slice(2)) })
      }
    },
    ports,
    nonces
  })
}
