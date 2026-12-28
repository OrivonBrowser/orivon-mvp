// Two web3:// sites on an anvil: a contract in manual mode (ERC-6860) and one in resource-request mode (ERC-5219, with the chunks of ERC-7617),
// put at fixed addresses with `anvil_setCode`. The Solidity is in `web3-sites/` and `web3-sites/bytecode.json` holds what it compiles to
// (the compiler and its flags are named there); a spec that needs a different page changes the source and compiles it again.

import { readFileSync } from 'node:fs'

interface Bytecode {
  readonly compiler: string
  readonly manual: { readonly source: string, readonly code: string }
  readonly resource: { readonly source: string, readonly code: string }
}

const BYTECODE = JSON.parse(readFileSync(new URL('./web3-sites/bytecode.json', import.meta.url), 'utf8')) as Bytecode

/** Where each site is put: arbitrary, lower-case, and nothing else on a fresh anvil. */
export const MANUAL_SITE = '0x00000000000000000000000000000000000a1101'
export const RESOURCE_SITE = '0x00000000000000000000000000000000000a1102'
/** An address with no code on a fresh anvil. */
export const EMPTY_ADDRESS = '0x00000000000000000000000000000000000a1103'

async function rpc (url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) })
  const body = await response.json() as { result?: unknown, error?: { message: string } }
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

/** Puts the two sites on the node at `url` and checks the node reports the same bytes back. */
export async function installWeb3Sites (url: string): Promise<void> {
  for (const [address, code] of [[MANUAL_SITE, BYTECODE.manual.code], [RESOURCE_SITE, BYTECODE.resource.code]] as const) {
    await rpc(url, 'anvil_setCode', [address, code])
    const held = await rpc(url, 'eth_getCode', [address, 'latest'])
    if (held !== code) throw new Error(`the node does not hold the bytecode installed at ${address}`)
  }
}
