import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { pageScript } from '../../../../../scripts/build/bundles/page-script.js'
import { scriptImplementation } from '../../../../../scripts/build/bundles/script-implementation.js'
import { schemeConformance } from '../../../../main/integrations/scheme-conformance.js'
import { schemeFile } from '../../../../standards/schemes/index.js'
import { runSchemeConformance } from '../../../../standards/schemes/run.js'
import { WEB3_DECLARATION } from '../../integration/declaration.js'
import { WEB3_HOST_SOURCE } from '../../packet.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))

describe('the web3:// page the packet carries against the scheme file for web3', () => {
  const file = schemeFile('web3')
  let script: string
  // The script as the packet's build bundles it, run with a context that reads nothing: a vector that asked Ethereum, or any server, would fail.
  beforeAll(async () => { script = await pageScript(ROOT, WEB3_HOST_SOURCE, 'orivonPacket') }, 60_000)

  it('passes every offline vector of the file, through the runner an installed row is held to, and shows it answers something', async () => {
    expect(file).toBeDefined()
    const report = await runSchemeConformance(file as NonNullable<typeof file>, scriptImplementation(script, 'PROTOCOL_0_1').call)
    expect(report.failed).toEqual([])
    expect(report.ran).toBeGreaterThanOrEqual(13)
    // The one vector the file marks `live` needs the real network, so no install runs it; none is left out here.
    expect(report.skipped).toBe((file as NonNullable<typeof file>).vectors.filter((vector) => vector.live === true).length)
    expect(report.answered).toBeGreaterThan(0)
  })

  it('passes them through the hook an install runs, with the declaration the packet carries', async () => {
    const report = await schemeConformance(WEB3_DECLARATION, 'PROTOCOL_0_1', scriptImplementation(script, 'PROTOCOL_0_1').call)
    expect(report).toMatchObject({ failed: [], skipped: 1 })
  })

  it('fails a page that spells a name another way, or provides no protocol, so the vectors are held to something', async () => {
    const wrong = 'window.orivonIntegration.provide("PROTOCOL_0_1", { canonical: async () => ({ name: "x", refusal: null }), mount: async () => ({ mountId: "1", identity: "x", problem: null, detail: null }), read: async () => ({}) })'
    const report = await runSchemeConformance(file as NonNullable<typeof file>, scriptImplementation(wrong, 'PROTOCOL_0_1').call)
    expect(report.failed.length).toBeGreaterThan(0)
    expect(() => scriptImplementation('console.log("nothing is provided")', 'PROTOCOL_0_1')).toThrow('provides no PROTOCOL_0_1')
  })
})
