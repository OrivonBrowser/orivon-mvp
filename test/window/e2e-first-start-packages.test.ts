// What the packages a build carries meet on a fresh profile's first start: the pass that adds them runs before the first web page may load, and the score provider it ends with is added as every
// other package is, with nothing read of the provider (its address is a `.eth` name, which a first start cannot prove for minutes). The subject is that the provider's row is there when web pages may
// load, in a try of its own that took no longer than a package's own add; its scores are read when a lookup asks, as any other request of the browser goes.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { packetDeclarations, recordedOutcome, recordedTries, siteRows } from '../integrations/preinstalled-support.js'
import { profileOf } from '../web3/app-update-support.js'

const TEST_TIMEOUT_MS = 120_000
/** The longest the provider's packet may take in the pass: an add that reads nothing over the network ends in a second or two, where a read of a name no light client has proven yet takes minutes. */
const PACKET_ADD_MS = 20_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** How long the pass's log line says the try of the packet at `host` took, when it names it as added. */
function addedInMs (output: string, host: string): number | undefined {
  const line = /\[preinstalled\] the pass took \d+ ms: ([^\n]*)/.exec(output)?.[1]
  const own = line?.split(', ').find((each) => each.startsWith(`${host} `))
  const match = /^\S+ (\d+) ms \(installed(?:; checked by the build)?\)$/.exec(own ?? '')
  return match === null ? undefined : Number(match[1])
}

it('adds the score provider a build carries with the first pass of a profile, before the first web page, reading nothing of the provider', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    expect(await waitFor(() => mainOutput(app).includes('[orivon][startup] ')), 'the start printed its line').toBe(true)
    const userData = profileOf(app)
    const providers: Array<(typeof PREINSTALLED_PACKETS)[number]> = []
    for (const packet of PREINSTALLED_PACKETS) {
      if ((await packetDeclarations(packet)).some((declaration) => declaration.type === 'web3-score')) providers.push(packet)
    }
    expect(providers, 'the build carries a packet that declares a score provider').not.toEqual([])
    const output = mainOutput(app)
    for (const packet of providers) {
      const origin = originOf(packet)
      expect(recordedOutcome(userData, origin), `${packet.name} is added by the time web pages may load`).toBe('installed')
      expect(recordedTries(userData, origin), `${packet.name} took one try`).toBe(1)
      expect(siteRows(userData, origin).map((row) => row.id), `${packet.name} has the row of each id it lists`).toEqual(expect.arrayContaining(packet.ids.map((id) => `${origin}#${id}`)))
      const took = addedInMs(output, new URL(origin).host)
      expect(took, `the pass's line names the try of ${packet.name}: ${output.slice(output.indexOf('[preinstalled] the pass took'), output.indexOf('[preinstalled] the pass took') + 300)}`).toBeDefined()
      expect(took ?? Number.POSITIVE_INFINITY, `${packet.name} waited on nothing`).toBeLessThan(PACKET_ADD_MS)
    }
    expect(output, 'no read of a provider is made for an install').not.toContain('score provider check')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
