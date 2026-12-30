// The servers the resolver asks, on loopback under a certificate of their own names, for the specs of the package in the real shell: they answer the reader contract's one call
// and the accounts of a Solana name from the records a spec gives them, exactly as the real ones do, and write down who was asked what.
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { base58, base64 } from '@scure/base'
import { decodeFunctionData, encodeFunctionResult, parseAbi, zeroAddress } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
import { KEYS } from '../integration/records.js'
import type { Held } from '../integration/records.js'
import { SERVER_HOSTS } from '../integration/servers.js'
import { PROGRAM, TOKEN_PROGRAM, propertiesOf, recordOf, tokenOf } from '../integration/solana.js'

const abi = parseAbi(['function getData(string[] keys, uint256 tokenId) view returns (address resolver, address owner, string[] values)'])
const HOLDER = `0x${'11'.repeat(20)}` as const

/** The reader contract's reply about a name that holds `held`, or that nobody holds. */
export const replyOf = (held: Held | null): Hex => encodeFunctionResult({ abi, functionName: 'getData', result: held === null ? [zeroAddress, zeroAddress, KEYS.map(() => '')] : [HOLDER, HOLDER, KEYS.map((key) => held[key] ?? '')] })

interface Account { readonly owner: string, readonly data: readonly [string, 'base64'] }
const account = (owner: string, bytes: Uint8Array): Account => ({ owner, data: [base64.encode(bytes), 'base64'] })

/** The accounts of a Solana name that holds `held`, by address: its token, its properties at version 0 and one for each record. */
function accountsOf (name: string, held: Held): Map<string, Account> {
  const [label = '', ending = ''] = name.split('.')
  const token = tokenOf(label, ending)
  const mint = new Uint8Array(82)
  mint[36] = 1
  const accounts = new Map([
    [base58.encode(token), account(TOKEN_PROGRAM, mint)],
    [base58.encode(propertiesOf(token)), account(PROGRAM, Uint8Array.from([247, 96, 98, 87, 105, 137, 116, 194, ...new Uint8Array(16)]))]
  ])
  for (const key of KEYS) {
    const value = held[key]
    if (value === undefined) continue
    const text = new TextEncoder().encode(value)
    const bytes = new Uint8Array(12 + text.length)
    bytes.set([254, 233, 117, 252, 76, 166, 146, 139])
    new DataView(bytes.buffer).setUint32(8, text.length, true)
    bytes.set(text, 12)
    accounts.set(base58.encode(recordOf(token, 0n, key)), account(PROGRAM, bytes))
  }
  return accounts
}

export interface ChainServers {
  readonly identity: ServerIdentity
  /** Every call heard, in order. */
  readonly asked: Array<{ readonly host: string, readonly method: string, readonly name: string | undefined, readonly cookie: boolean, readonly referrer: boolean }>
  /** What `ServerIdentity.env` takes to send every server of the declaration here. */
  readonly ports: Record<string, number>
  readonly close: () => void
}

/** Starts the servers over `names`, what each name holds. `lies` replaces what one server says of a name. A name in neither is nobody's. */
export async function startChainServers (names: Readonly<Record<string, Held>>, lies: Readonly<Record<string, Readonly<Record<string, Held>>>> = {}): Promise<ChainServers> {
  const asked: ChainServers['asked'] = []
  const identity = serverIdentity(SERVER_HOSTS)
  const byToken = new Map(Object.keys(names).map((name) => [BigInt(namehash(name)), name]))
  const accounts = new Map(Object.entries(names).filter(([name]) => name.split('.').length === 2).flatMap(([name, held]) => [...accountsOf(name, held)]))
  const server = createServer({ cert: identity.cert, key: identity.key }, (request, response) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' }
    if (request.method === 'OPTIONS') { response.writeHead(204, headers).end(); return }
    let body = ''
    request.on('data', (part: Buffer) => { body += part.toString() })
    request.on('end', () => {
      const host = (request.headers.host ?? '').split(':')[0] ?? ''
      const { method, params } = JSON.parse(body) as { method: string, params: [unknown] }
      const heard = { host, method, cookie: request.headers.cookie !== undefined, referrer: request.headers.referer !== undefined }
      let result: unknown
      if (method === 'getMultipleAccounts') {
        asked.push({ ...heard, name: undefined })
        result = { context: { slot: 1 }, value: (params[0] as string[]).map((address) => accounts.get(address) ?? null) }
      } else {
        const [, token] = decodeFunctionData({ abi, data: (params[0] as { data: Hex }).data }).args
        const name = byToken.get(token)
        asked.push({ ...heard, name })
        result = replyOf(name === undefined ? null : lies[host]?.[name] ?? names[name] ?? null)
      }
      response.writeHead(200, headers).end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  return { identity, asked, ports: Object.fromEntries(SERVER_HOSTS.map((host) => [`${host}:443`, port])), close: () => { server.close(); identity.close() } }
}
