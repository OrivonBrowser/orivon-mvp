// A name an integration's page dials is judged by where the name leads, at every dial, by the browser's own check of a connection: the page resolves nothing itself and dials only the addresses
// that check hands back. The fixture node page (`test/apps/integrations/node-pages/node-port/`) lists `*:*` in `tcp.connect`, which covers no loopback or private address, and says `askConnect`, so it may
// dial any public server and is asked at its dial about one address on this computer or a home network, as a node the person points at a server of their own is. Here a name that looks public to every
// check made before the connection is mapped to this computer by the run's resolver, and a stand-in listens there. While nothing the page holds names that address, the page, asked to open a connection to the
// name, is answered `unreachable`, as for a name that does not exist (a grant of public addresses says nothing of what else a name leads to), and is not asked about: the wildcard covers only a public
// address, and a name is never asked about. The listener hears nothing. The same page's connection to the stand-in's own
// address is asked about at its first dial, the sheet names that address and never the name that was mapped to it, and once the person allows it the connection is let through and the stand-in hears it.
// That grant names one address and one port, and it is all that lets the name through: the name dialled again reaches the same listener (an address the person allowed is that address wherever a name leads to it),
// and the name dialled at the port of another listener, which no grant names, is refused as before. A name no rule of the run maps is answered the same, and the listener's own address connects once allowed:
// the refusal of the name was the browser's judgment of where it leads, and not the network's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-dial-judged-where-it-leads.test.ts
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, launchShell } from '../support/qa-helpers.js'
import { seam } from './channel-support.js'
import { FIXTURE_NODE, FIXTURE_NODE_PORT, listFixtureNode } from './node-port-listing.js'
import type { Attempt } from './node-port-listing.js'

/** A name that looks public to every check made before the connection and that the run's resolver maps to this computer. */
const HOST_REBIND = 'dial-rebind.test'
/** A name no rule of the run's resolver maps: its lookup finds nothing. */
const HOST_UNMAPPED = 'dial-unmapped.test'

let app: ElectronApplication
let listing: Awaited<ReturnType<typeof listFixtureNode>>
type Counting = { readonly port: number, readonly accepted: () => number, readonly close: () => Promise<void> }
let standIn: Counting
/** A listener of another port, which no grant of the page names. */
let other: Counting

/** A TCP server on loopback that counts the connections it accepted: a socket sends nothing, so its connection is the arrival. */
async function startCounting (): Promise<Counting> {
  let count = 0
  const server: Server = createServer((socket) => { count += 1; socket.end() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, accepted: () => count, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) } }
}

beforeAll(async () => {
  standIn = await startCounting()
  other = await startCounting()
  // The port the node's declaration lists is never taken: nothing here asks what the node holds, only what its page may dial.
  listing = await listFixtureNode(FIXTURE_NODE_PORT, { askConnect: true, hold: false })
  const launched = await launchShell({ env: listing.env, args: [`--host-resolver-rules=MAP ${HOST_REBIND} 127.0.0.1, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`] })
  app = launched.app
  await stubNativeDialogs(app)
  const started = await seam<{ ok: boolean }>(app, 'start', FIXTURE_NODE)
  if (!started.ok) throw new Error(`the node's page did not start: ${JSON.stringify(started)}`)
}, 120_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
  listing?.dispose()
  await standIn?.close()
  await other?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** One connection the node's page opens with its own sockets, to `host`:`port`: whether it opened, or the code the browser refused it with. */
const dials = async (host: string, port: number): Promise<Attempt> => await seam<Attempt>(app, 'call', FIXTURE_NODE, 'probeNet', { kind: 'connect', host, port })

it('[app:integration-dial-judged-where-the-name-leads] refuses a page\'s dial of a public name that leads to this computer without asking while nothing it holds names that address, and lets the name through only to the address and port the person allowed', async () => {
  // A name no rule maps: its lookup finds nothing, so the dial ends unreachable and nothing is asked. The refusal of the mapped name below reads the same.
  expect(await dials(HOST_UNMAPPED, standIn.port), 'a name that leads nowhere is unreachable').toEqual({ ok: false, code: 'unreachable' })
  expect(await questionGone(app)).toBe(true)

  // The name leads to the stand-in's host, and the wildcard of the declaration covers only a public address: the dial is answered as for a name that leads nowhere, with nothing asked and nothing connected.
  const byName = await dials(HOST_REBIND, standIn.port)
  expect(byName, 'a dial of a name that leads to this computer reads as a name that leads nowhere').toEqual({ ok: false, code: 'unreachable' })
  expect(await questionGone(app), 'and the person is not asked about it: a name is never asked about').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(standIn.accepted(), 'and the listener the name is mapped to hears nothing').toBe(0)

  // The same page's dial of the listener's own address is asked about at its first dial, and let through once the person says yes: the listener answers when the browser lets a connection to it
  // through, so the refusal of the name was the browser's judgment and not the network's.
  const connecting = dials('127.0.0.1', standIn.port)
  const said = await readQuestion(await waitQuestion(app))
  // The sheet names the listener's own address, never the name that was mapped to it.
  expect(said.message).toBe(`⚠ Connect to 127.0.0.1 on port ${String(standIn.port)}`)
  expect(JSON.stringify(said)).not.toContain(HOST_REBIND)
  await answerQuestion(app, 'Allow')
  expect(await connecting).toEqual({ ok: true })
  expect(await waitFor(() => standIn.accepted() >= 1), 'the listener heard the dial the person allowed').toBe(true)

  // What the person allowed is that address at that port, wherever a name leads to it: the name now reaches the listener, with no question, and the same name at the port of another listener,
  // which nothing the page holds names, is refused as it was before.
  expect(await dials(HOST_REBIND, standIn.port), 'the name leads to an address the page holds a grant for').toEqual({ ok: true })
  expect(await waitFor(() => standIn.accepted() >= 2), 'and the listener heard the dial of the name').toBe(true)
  expect(await dials(HOST_REBIND, other.port), 'the name at a port no grant names is refused').toEqual({ ok: false, code: 'unreachable' })
  expect(await questionGone(app)).toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(other.accepted(), 'and the listener there hears nothing').toBe(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
