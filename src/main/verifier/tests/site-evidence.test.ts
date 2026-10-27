import { describe, expect, it, vi } from 'vitest'
import type { HostLoadChoice } from '../../../protocols/verifier-host/protocol.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { createSiteEvidence } from '../site-evidence.js'

function evidenceWith (choiceOf: (origin: string) => HostLoadChoice) {
  const request = vi.fn(async () => null)
  const evidence = createSiteEvidence({ supervisor: () => ({ request }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf, summary: () => '' })
  return { request, evidence }
}

describe('siteProvenance', () => {
  it("asks about the mount made under the site's own choice, so the popover shows the source the person picked", async () => {
    const { request, evidence } = evidenceWith((origin) => origin === 'https://pick.eth' ? { loadFrom: 'swarm-node' } : {})
    await evidence.siteProvenance('https://pick.eth')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'pick.eth', partition: 'https://pick.eth', loadFrom: 'swarm-node' })
  })

  it('sends no choice for a site that has none', async () => {
    const { request, evidence } = evidenceWith(() => ({}))
    await evidence.siteProvenance('https://plain.eth')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'plain.eth', partition: 'https://plain.eth' })
  })
})
