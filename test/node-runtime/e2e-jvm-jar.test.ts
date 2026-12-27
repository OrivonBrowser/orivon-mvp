// A site that ships a program built as Java is and a .jar, and starts it in its tab: the program serves HTTP, dials another
// server by TCP and UDP, starts a second program and writes files, under the site's own grants. Here the program is a stand-in,
// jvm-jar/stand-in.c, which does what the program in the jar does and prints the same lines; e2e-jvm-jar-java.test.ts holds the
// same cases against a built Java.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-jvm-jar.test.ts
import { afterAll, beforeAll, describe, it } from 'vitest'
import { dialsAServer, doesItAll, isRefused, keepsItsFiles, runsInTwoTabs, servesThePage, Sites, standIn, startsAnother } from './jvm-jar/cases.js'

describe('a program built as Java is, in the tab of a site that ships it', () => {
  const sites = new Sites('stand-in', standIn())
  beforeAll(async () => { await sites.start() }, 120_000)
  afterAll(async () => { await sites.close() }, 60_000)

  it('[app:wasix-page-shows-its-program-server] serves HTTP on loopback, which the page asks and shows in a frame', async () => { await servesThePage(sites) }, 90_000)
  it('[app:wasix-dials-tcp-and-udp] dials a server by TCP, and sends it a datagram and gets one back', async () => { await dialsAServer(sites) }, 60_000)
  it('[app:wasix-in-page-starts-itself] starts a second program from the files the page gave it', async () => { await startsAnother(sites) }, 60_000)
  it('[app:wasix-files-outlive-the-tab] writes a file that is there when its tab was closed and another opened', async () => { await keepsItsFiles(sites) }, 90_000)
  it('[app:wasix-datagrams-refused-without-grant] is refused by TCP and by UDP on a site that asked for no network, and nothing reaches the server', async () => { await isRefused(sites) }, 60_000)
  it('[app:wasix-one-program-in-each-tab] runs in two tabs of one site at once, which share its ports and end apart', async () => { await runsInTwoTabs(sites) }, 90_000)
  it('does all of it in one run', async () => { await doesItAll(sites) }, 60_000)
})
