// An app whose peers may be in the same home asks for the devices on the person's own network as a question of its own
// (`udp.send.lan`). This proves it through the real shell, answered the way a person answers it: the first-visit panel
// with its switches, then the key's popup, while the page holds its sockets open.
//
// The other "device" is this computer at its own address on its network, which counts as one: what listens there is open
// to the network. So nothing leaves the machine, and the machine must be on a network with a private address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-local-network.test.ts
import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visitWithoutPage } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { appManifest, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Refusal, Reply } from './local-network-entry.js'

const SENTENCE = 'Talk to the devices in your home: your router, printer, TV and anything else on the same network'
const BIND_RANGE = '47200-47300'
const PRIVATE_IPV4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** This computer on its network: its address, and the address that reaches every device there. */
function ownNetwork (): { address: string, broadcast: string } {
  const found = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((one) => one.family === 'IPv4' && !one.internal && PRIVATE_IPV4.test(one.address) && !one.netmask.startsWith('255.255.255.25'))
  if (found === undefined) throw new Error('this spec needs a network with a private IPv4 address (10.x, 172.16-31.x or 192.168.x), and this machine has none')
  const mask = found.netmask.split('.').map(Number)
  return { address: found.address, broadcast: found.address.split('.').map((part, index) => Number(part) | (~(mask[index] ?? 0) & 0xff)).join('.') }
}

interface Echo { readonly socket: Socket, readonly port: number, readonly heard: string[] }

/** Another program that answers each datagram, reachable at every address of this computer. */
async function startEcho (): Promise<Echo> {
  const socket = createSocket('udp4')
  const heard: string[] = []
  socket.on('message', (data, from) => { heard.push(data.toString()); socket.send(data, from.port, from.address) })
  await new Promise<void>((resolve) => { socket.bind(0, '0.0.0.0', resolve) })
  return { socket, port: (socket.address() as AddressInfo).port, heard }
}

interface PageApi { ask: (address: string, port: number, text: string) => Promise<Reply | null>, refusals: (targets: ReadonlyArray<readonly [string, number]>) => Promise<Refusal[]> }

const ask = async (view: Page, address: string, port: number, text: string): Promise<Reply | null> =>
  await view.evaluate(async ([to, at, line]) => await (globalThis as unknown as { localNetworkE2e: PageApi }).localNetworkE2e.ask(to, at, line), [address, port, text] as const)
const refusals = async (view: Page, targets: ReadonlyArray<readonly [string, number]>): Promise<Refusal[]> =>
  await view.evaluate(async (list) => await (globalThis as unknown as { localNetworkE2e: PageApi }).localNetworkE2e.refusals(list), targets)

/** The key's popup, opened, with one row per permission. */
async function openKeyPopup (app: ElectronApplication, chrome: Page): Promise<Page> {
  const shown = (): Page | undefined => app.windows().find((page) => page.url().includes('/site-info/') && !page.isClosed())
  await waitFor(async () => (await chrome.getAttribute('#site-permissions-btn', 'hidden')) === null, 15_000)
  if (shown() === undefined) await chrome.click('#site-permissions-btn')
  await waitFor(() => shown() !== undefined, 5_000)
  const popup = shown()
  if (popup === undefined) throw new Error('the key opened no popup')
  await popup.waitForSelector('.row-list .row')
  return popup
}

/** Switches the local-network row on or off in the popup and confirms it, as a person does. */
async function switchLocalNetwork (popup: Page, on: boolean): Promise<void> {
  const control = popup.locator('.row-list .row', { hasText: SENTENCE }).locator('.switch')
  expect(await control.getAttribute('aria-checked')).toBe(String(!on))
  await control.click()
  await popup.click('button.btn-primary:has-text("Confirm")')
  expect(await waitFor(async () => (await control.getAttribute('aria-checked')) === String(on), 10_000)).toBe(true)
}

it('[app:local-network-is-its-own-question] [app:udp-send-lan-reaches-a-device-at-home] the person allows the internet and not the home network, and *:* reaches no device there; switched on, a dgram socket already open reaches one and nothing else; switched off, its next datagram is refused', async () => {
  const own = ownNetwork()
  const echo = await startEcho()
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./local-network-entry.ts', import.meta.url))))
  const manifest = appManifest('local-network', { net: { udp: { bind: { network: [BIND_RANGE] }, send: ['*:*'], sendLan: ['*'] } } })
  let server: AppServer | undefined
  let app: ElectronApplication | undefined
  try {
    server = await startAppServer({
      '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>local network</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body><script src="/app.js"></script></body>' },
      '/app.js': { type: 'text/javascript', body: script },
      '/.well-known/orivon.json': { type: 'application/json', body: JSON.stringify(manifest) }
    })
    const launched = await launchShell()
    app = launched.app
    const { chrome } = launched
    const running = app
    const url = `${server.origin}/`
    await stubNativeDialogs(running)
    await visitWithoutPage(running, chrome, url)

    // ---- the question: a row of its own, a warning, in words with no address in them
    const panel = await waitQuestion(running)
    await panel.waitForSelector('.q:not(.arming)')
    const asked = await readQuestion(panel)
    expect(asked.warning).toBe(true)
    expect(asked.choices.map((row) => row.includes(SENTENCE)), `one row, the first: ${JSON.stringify(asked.choices)}`).toEqual([true, false, false])
    expect((await readSwitches(panel)).map((row) => row.capability).sort()).toEqual(['udp.bind.network', 'udp.send', 'udp.send.lan'])
    // ---- the internet yes, the home network no
    await switchRow(panel, 'udp.bind.network')
    await switchRow(panel, 'udp.send')
    await answerQuestion(running, 'Close')
    let view: Page | undefined
    expect(await waitFor(async () => {
      view = findViewShowing(running, chrome, url)
      try { return view !== undefined && await view.evaluate(() => !/\[native code\]/.test(String(globalThis.fetch))) } catch { return false }
    }, 25_000), 'the tab became the app').toBe(true)
    const page = view as unknown as Page
    await waitForPageGlobal(page, 'localNetworkE2e')

    expect(await refusals(page, [[own.address, echo.port], [`::ffff:${own.address}`, echo.port]]), '*:* alone').toEqual([
      { address: own.address, port: echo.port, code: 'denied' }, { address: `::ffff:${own.address}`, port: echo.port, code: 'denied' }
    ])
    expect(await ask(page, own.address, echo.port, 'before'), 'nothing answers a datagram that never left').toBeNull()
    expect(echo.heard).toEqual([])

    // ---- switched on, with the sockets open since before
    await switchLocalNetwork(await openKeyPopup(running, chrome), true)
    expect(await ask(page, own.address, echo.port, 'allowed')).toEqual({ text: 'allowed', address: own.address, port: echo.port })
    const never: ReadonlyArray<readonly [string, number]> = [
      ['127.0.0.1', echo.port], ['::ffff:127.0.0.1', echo.port], ['localhost', echo.port], ['169.254.169.254', echo.port], ['169.254.1.1', echo.port],
      ['224.0.0.251', 5353], ['239.255.255.250', 1900], ['255.255.255.255', echo.port], [own.broadcast, echo.port], ['0.0.0.0', echo.port], ['100.64.0.1', echo.port],
      ['fe80::1', echo.port], [own.address, 53], [own.address, 5351]
    ]
    expect(await refusals(page, never)).toEqual(never.map(([address, port]) => ({ address, port, code: 'denied' })))
    expect(echo.heard).toEqual(['allowed'])

    // ---- taken back: the next datagram on the same sockets
    await switchLocalNetwork(await openKeyPopup(running, chrome), false)
    expect(await refusals(page, [[own.address, echo.port]])).toEqual([{ address: own.address, port: echo.port, code: 'denied' }])
    expect(await ask(page, own.address, echo.port, 'after')).toBeNull()
    expect(echo.heard, 'the other program heard the one datagram that was allowed').toEqual(['allowed'])
    expect(await noNativeDialogs(running)).toEqual([])
  } finally {
    await app?.close().catch(() => {})
    await server?.close()
    await new Promise<void>((resolve) => { echo.socket.close(() => { resolve() }) })
  }
}, QA_TEST_TIMEOUT_MS * 2)
