// An Ethereum endpoint holding one FlatDirectory (ERC-5018) whose files are kept in EthStorage's blob storage: the directory answers what
// Ethereum holds of a file (its mode, size, number of pieces and the hash of each) and reverts, as it does on a node that is not EthStorage's,
// when the file itself is read. The specs that open its files never reach an EthStorage server: the one a page asks is a fixed address of the
// internet, so what they check is what a page says when it has none.

import { bytesOf, stored } from '../../src/protocols/web3/ethstorage/tests/ethstorage-fixtures.js'
import { flatDirectory } from '../../src/protocols/web3/ethstorage/tests/flat-directory.js'
import type { Contract } from '../../src/protocols/web3/tests/chain.test-helpers.js'
import type { RunningEthRpcFixture } from './eth-rpc-fixture.js'
import { startChainOf } from './web3-chain-fixture.js'

/** Arbitrary, lower-case, and nothing else on the endpoint. */
export const ETHSTORAGE_SITE = '0x00000000000000000000000000000000000a1201'

export interface EthStorageChain {
  readonly node: RunningEthRpcFixture
  /** The signatures the directory was asked, in order. */
  readonly asked: readonly string[]
}

export async function startEthStorageChain (): Promise<EthStorageChain> {
  const asked: string[] = []
  const directory: Contract = flatDirectory({
    files: { 'index.html': stored([bytesOf(4000, 1), bytesOf(1500, 2)]).file },
    defaultFile: 'index.html'
  }, asked)
  return { node: await startChainOf(new Map([[ETHSTORAGE_SITE, directory]])), asked }
}
