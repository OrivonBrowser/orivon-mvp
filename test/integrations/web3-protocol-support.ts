// What the specs of the web3:// protocol the browser ships share: a node that answers after a wait the spec sets (so the loading screen
// can be read), the page a tab shows for an address, and what a list row offers the person.
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from 'playwright'

export const WEB3_ROW_NAME = 'web3:// on Ethereum'
export const WEB3_ROW_ID = 'builtin:web3'
export const WEB3_SCHEME = 'web3'
export const WEB3_HEADING = 'web3:// addresses'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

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
