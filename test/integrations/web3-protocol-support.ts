// What the specs of the web3:// protocol the browser adds at its first start share: the packet's files as the build makes them, a node that answers after a wait the spec sets
// (so the loading screen can be read), the page a tab shows for an address, and what a list row offers the person.
import { readFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { builtPackets } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { WEB3_ADDRESS, WEB3_ROW_ID } from '../../src/packages/web3/integration/declaration.js'
import { WEB3_PACKET } from '../../src/packages/web3/main/index.js'

export { WEB3_ROW_ID }
export const WEB3_ROW_NAME = 'web3:// on Ethereum'
export const WEB3_SCHEME = 'web3'
/** The site the packet is added from: what a row's name says it came from, beside the name. */
export const WEB3_PACKET_SITE = WEB3_ADDRESS
export const WEB3_HEADING = 'web3:// addresses'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The web3 packet as the build makes it: its files by canonical path, the manifest included, and the hash they are listed under. */
export async function builtWeb3Packet (root: string): Promise<BuiltPacket> {
  const [built] = await builtPackets(root, { packets: [WEB3_PACKET], sites: [] })
  if (built === undefined) throw new Error('the web3 packet was not built')
  return built
}

/** The identifier the providers are asked about the web3:// integration the packet adds, as the build recorded it beside the browser's code. */
export function packetWeb3Id (root: string): string {
  const record = JSON.parse(readFileSync(join(root, 'out', 'main', 'shipped-integrations', 'preinstalled-web3-web3.json'), 'utf8')) as { id?: unknown }
  if (typeof record.id !== 'string') throw new Error('the build recorded no identifier for the web3:// integration its packet adds')
  return record.id
}

/** The origin a tab is on for `address` once it is open: the address is its own host under the scheme's suffix. */
export const originOf = (address: string): string => `https://${address.toLowerCase()}.web3.orivon`

export interface DelayedNode {
  /** The origin `ORIVON_TEST_ETH_RPC` takes. */
  readonly url: string
  /** The wait before each answer from now on. */
  setDelay: (ms: number) => void
  /** How many requests the node has been asked. */
  asked: () => number
  close: () => Promise<void>
}

/** Forwards every request to the node at `target` and answers after `setDelay`'s wait. */
export async function delayedNode (target: string): Promise<DelayedNode> {
  let delay = 0
  let count = 0
  const upstream = new URL(target)
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    count++
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const forward = httpRequest({ host: upstream.hostname, port: upstream.port, path: '/', method: 'POST', headers: { 'content-type': 'application/json' } }, (answer) => {
        const body: Buffer[] = []
        answer.on('data', (chunk: Buffer) => body.push(chunk))
        answer.on('end', () => {
          setTimeout(() => { res.writeHead(answer.statusCode ?? 502, { 'content-type': 'application/json' }).end(Buffer.concat(body)) }, delay)
        })
      })
      forward.on('error', () => { res.writeHead(502).end() })
      forward.end(Buffer.concat(chunks))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    setDelay: (ms) => { delay = ms },
    asked: () => count,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** What a row of the Integrations list offers: the words of its buttons and the labels of its switches, in the order drawn. */
export async function controlsOf (row: Locator): Promise<string[]> {
  return await row.evaluate((item) => [
    ...[...item.querySelectorAll('button')].map((button) => `button: ${button.getAttribute('aria-label') ?? button.textContent ?? ''}`),
    ...[...item.querySelectorAll('input[type=checkbox]')].map((input) => `switch: ${input.getAttribute('aria-label') ?? ''}`)
  ])
}

/** What a row says of its health, read from the list page. */
export async function healthOfRow (page: Page, name: string): Promise<string> {
  return ((await page.locator('.irow', { hasText: name }).first().locator('.row-health').textContent()) ?? '').trim()
}

/** One command of the Integrations page's own channel, as the page sends it. */
export async function request (page: Page, command: object): Promise<unknown> {
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
}
