// Java itself in the tab of a site that ships a .jar nobody changed: the cases of e2e-jvm-jar.test.ts with a built Java.
// Opt-in, and reported as skipped otherwise: ORIVON_JVM_DIST names the folder of a built one (`jdk.json`, the program, the files it
// reads) and ORIVON_JVM_JAR the jar, both from orivon-jvm-wasm (its tests/jars/tab makes the jar). ORIVON_JVM_OPTIONS adds options
// of Java, split at spaces.
//
//   ORIVON_JVM_DIST=<dist> ORIVON_JVM_JAR=<tab.jar> node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-jvm-jar-java.test.ts
import { afterAll, beforeAll, describe, it } from 'vitest'
import { dialsAServer, doesItAll, isRefused, JAVA_TIMEOUT, keepsItsFiles, runsInTwoTabs, servesThePage, Sites, speaksTls, realJava, startsAnother } from './jvm-jar/cases.js'

const FOLDER = process.env['ORIVON_JVM_DIST']
const JAR = process.env['ORIVON_JVM_JAR']
const OPTIONS = (process.env['ORIVON_JVM_OPTIONS'] ?? '').split(' ').filter((option) => option !== '')
const HAS_JAVA = FOLDER !== undefined && JAR !== undefined

if (!HAS_JAVA) console.warn('\n*** e2e-jvm-jar-java: JAVA ITSELF IS NOT TESTED. Name a built one in ORIVON_JVM_DIST and the jar in ORIVON_JVM_JAR. ***\n')

describe.skipIf(!HAS_JAVA)(`Java itself, in the tab of a site that ships a jar${HAS_JAVA ? '' : ' (SKIPPED: ORIVON_JVM_DIST and ORIVON_JVM_JAR are not set)'}`, () => {
  let sites: Sites
  beforeAll(async () => {
    sites = new Sites('java', realJava(FOLDER as string, JAR as string, OPTIONS))
    await sites.start()
  }, JAVA_TIMEOUT)
  afterAll(async () => { await sites.close() }, 60_000)

  it('serves HTTP on loopback, which the page asks and shows in a frame', async () => { await servesThePage(sites) }, JAVA_TIMEOUT)
  it('dials a server by TCP, and sends it a datagram and gets one back', async () => { await dialsAServer(sites) }, JAVA_TIMEOUT)
  it('speaks TLS as a server with a certificate of its own and as a client, and refuses one it does not trust', async () => { await speaksTls(sites) }, JAVA_TIMEOUT)
  it('starts a second Java', async () => { await startsAnother(sites) }, JAVA_TIMEOUT)
  it('writes a file that is there when its tab was closed and another opened', async () => { await keepsItsFiles(sites) }, JAVA_TIMEOUT)
  it('is refused by TCP and by UDP on a site that asked for no network, and nothing reaches the server', async () => { await isRefused(sites) }, JAVA_TIMEOUT)
  it('runs in two tabs of one site at once', async () => { await runsInTwoTabs(sites) }, JAVA_TIMEOUT)
  it('does all of it in one run', async () => { await doesItAll(sites) }, JAVA_TIMEOUT)
})
