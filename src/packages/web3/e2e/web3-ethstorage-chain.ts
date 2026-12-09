// An Ethereum endpoint holding one FlatDirectory (ERC-5018) whose file is kept in EthStorage's blob storage: the directory answers what
// Ethereum holds of a file (its mode, size, number of pieces and the hash of each, those of a piece recorded from mainnet) and reverts, as it
// does on a node that is not EthStorage's, when the file itself is read. The piece itself is the stand-in server's (`ethstorage-server.ts`).

import { pieceHash } from '../client/ethstorage/tests/recorded-pieces.js'
import { flatDirectory } from '../client/ethstorage/tests/flat-directory.js'
import type { Contract } from '../client/tests/chain.test-helpers.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { STORED_FILE } from '../../../../test/support/ethstorage-server.js'
import { startChainOf } from '../../../../test/support/web3-chain-fixture.js'

/** Arbitrary, lower-case, and nothing else on the endpoint. */
export const ETHSTORAGE_SITE = '0x00000000000000000000000000000000000a1201'

export interface EthStorageChain {
  readonly node: RunningEthRpcFixture
  /** The signatures the directory was asked, in order. */
  readonly asked: readonly string[]
}

/** The directory at `ETHSTORAGE_SITE`, recording the signatures it is asked into `asked`. */
export const ethstorageDirectory = (asked: string[]): Contract => flatDirectory({
  files: { 'index.html': { size: STORED_FILE.length, held: [pieceHash(STORED_FILE)] } },
  defaultFile: 'index.html'
}, asked)

export async function startEthStorageChain (): Promise<EthStorageChain> {
  const asked: string[] = []
  return { node: await startChainOf(new Map([[ETHSTORAGE_SITE, ethstorageDirectory(asked)]])), asked }
}
