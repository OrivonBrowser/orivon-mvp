// What the specs of a website in a tunnel share: servers that count what reaches them directly, and a tab given the person's
// proxy that opens the website.

import { createSocket } from 'node:dgram'
import { createServer as createHttpServer } from 'node:http'
import type { RequestListener, Server } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { activeTabInfo, readTabDocument, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** This computer's address on its network: what a direct socket reaches, and what the SOCKS5 fixture maps elsewhere. */
export const HERE = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((card) => card.family === 'IPv4' && !card.internal)?.address

export interface Counting { readonly port: number, readonly connections: () => number, readonly closed: () => number, readonly close: () => Promise<void> }

/** A TCP echo on every interface that counts what reaches it. */
export async function counting (): Promise<Counting> {
  const open = new Set<Socket>()
  let connections = 0
  let closed = 0
  const server = createTcpServer((socket) => {
    connections += 1
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => { open.delete(socket); closed += 1 })
    socket.on('data', (chunk) => socket.write(chunk))
  })
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => connections,
    closed: () => closed,
    close: async () => {
      for (const socket of open) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

export interface CountingDatagrams { readonly port: number, readonly hits: () => number, readonly close: () => Promise<void> }

export async function countingDatagrams (): Promise<CountingDatagrams> {
  const socket = createSocket('udp4')
  let hits = 0
  socket.on('message', () => { hits += 1 })
  await new Promise<void>((resolve) => { socket.bind(0, '0.0.0.0', resolve) })
  return { port: socket.address().port, hits: () => hits, close: async () => { await new Promise<void>((resolve) => { socket.close(() => { resolve() }) }) } }
}

export interface Website { readonly server: Server, readonly port: number, readonly close: () => Promise<void> }

/** An HTTP server on loopback. */
export async function website (answer: RequestListener): Promise<Website> {
  const server = createHttpServer(answer)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

export const activeId = async (chrome: Page): Promise<string> => (await activeTabInfo(chrome)).activeId as string

export async function newTab (chrome: Page): Promise<string> {
  const before = (await tabIds(chrome)).length
  await chrome.click('#new-tab')
  expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
  return await activeId(chrome)
}

/** Sets the tab in front to a tunnel, as its tunnel list does: the person's proxy unless another is named. */
export async function giveProxy (app: ElectronApplication, chrome: Page, choice = 'socks5'): Promise<void> {
  const done = await app.evaluate((_electron, given) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string) => boolean } }).__orivonDevTabTunnel?.set(given.id, given.choice), { id: await activeId(chrome), choice })
  expect(done, 'the test seam found the tab').toBe(true)
}

/** Types `url` in the tab in front and returns its view (`viewShowing`). */
export async function openSite (app: ElectronApplication, chrome: Page, url: string, title: string, ready: string, others: readonly Page[] = []): Promise<Page> {
  await clickAddressBarRetrying(chrome, url)
  expect((await waitForTab(chrome, { address: url, title })).ok, 'the website shows').toBe(true)
  return await viewShowing(app, chrome, url, ready, others)
}

/** The view that shows `url`, once the page's script has set `ready` on the window: a view not in `others`. */
export async function viewShowing (app: ElectronApplication, chrome: Page, url: string, ready: string, others: readonly Page[] = []): Promise<Page> {
  let found: Page | undefined
  expect(await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      try {
        if (!others.includes(view) && (await readTabDocument(view) as { href?: string } | undefined)?.href === url) { found = view; return true }
      } catch {
        // a view that closed under the read is not the one
      }
    }
    return false
  }), 'a view shows the website').toBe(true)
  await waitForPageGlobal(found as Page, ready)
  return found as Page
}
