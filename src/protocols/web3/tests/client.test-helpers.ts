// A client over a fake chain and fake names, and the mount it hands back, shared by the specs of the three operations.

import { createWeb3Client, type Web3Client } from '../client.js'
import type { Web3Mount } from '../mount.js'
import { fakeChain, fakeNames, type Contract, type FakeChain, type FakeNames, type NameTable } from './chain.test-helpers.js'

export interface Setup {
  readonly chain: FakeChain
  readonly names: FakeNames
  readonly client: Web3Client
}

export function setup (contracts: Record<string, Contract>, table: NameTable = {}, block = 1_000_000): Setup {
  const chain = fakeChain({ contracts, block })
  const names = fakeNames(table)
  return { chain, names, client: createWeb3Client({ chain, names }) }
}

/** The mount of a name, or a failure of the test that says why it could not be made. */
export async function open (client: Web3Client, name: string): Promise<Web3Mount> {
  const mounted = await client.mount(name)
  if (mounted.mount === null) throw new Error(`mount of ${name} failed: ${mounted.problem}, ${mounted.detail}`)
  return mounted.mount
}

/** The body of a read as text, with the header names, for the cases that compare a whole answer. */
export const headerPairs = (headers: readonly { readonly name: string, readonly value: string }[]): string[][] => headers.map((header) => [header.name, header.value])
