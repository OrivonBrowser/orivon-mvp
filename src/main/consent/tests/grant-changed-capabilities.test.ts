import { afterEach, describe, expect, it, vi } from 'vitest'
import { grantChangedCapabilities } from '../grant-changed-capabilities.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'

const APP = 'https://app.example'

// ADR-0019 regression, against a REAL broker (createBroker), not a stub:
// grantChangedCapabilities is install-consent's OWN grant call -- the ONLY
// door web.context is meant to have (app.requestGrant refuses it
// unconditionally, main/request-grant.ts). A blanket 'web.context' refusal
// once lived inside decideGrantRequest (../../broker/policy/request-grant.js),
// which this function also calls through -- so accepting the install
// dialog for web.context would have silently granted NOTHING at all. Fixed
// by moving that refusal to request-grant.ts's own requestGrant instead;
// this file pins that install consent still works for web.context.
describe('grantChangedCapabilities -- web.context (ADR-0019)', () => {
  it('actually grants web.context when the manifest declares it -- the install-consent path must not be silently blocked', async () => {
    const broker = createBroker(baseDeps())
    const manifest = manifestWith({ web: { contexts: ['https://example.com'] } })
    await broker.registerApp(APP, manifest)

    await grantChangedCapabilities(broker, APP, manifest, ['web.context'])

    const grants = await broker.app.grants(APP)
    const webGrant = grants.find((g) => g.capability === 'web.context')
    expect(webGrant).toBeDefined()
    expect(webGrant?.patterns).toEqual(['https://example.com'])
  })

  it('does not re-grant (and so does not tear down live handles under) an unchanged web.context declaration', async () => {
    const broker = createBroker(baseDeps())
    const manifest = manifestWith({ web: { contexts: ['https://example.com'] } })
    await broker.registerApp(APP, manifest)
    await grantChangedCapabilities(broker, APP, manifest, ['web.context'])
    const first = (await broker.app.grants(APP)).find((g) => g.capability === 'web.context')

    await grantChangedCapabilities(broker, APP, manifest, ['web.context'])

    const second = (await broker.app.grants(APP)).find((g) => g.capability === 'web.context')
    expect(second?.id).toBe(first?.id)
  })
})

// A listener of a grants change that throws (a marks watch reading a tab the shell ended on purpose) used to reject `broker.grant` after the grant held, so this function logged
// "could not be granted" for a grant that was in the ledger. The broker now tells every listener and resolves, so nothing is logged for it.
describe('grantChangedCapabilities -- a listener of a grants change that throws', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('logs no failed grant for a grant that holds, and leaves the later listeners told', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broker = createBroker(baseDeps())
    const manifest = manifestWith({ web: { contexts: ['https://example.com'] } })
    await broker.registerApp(APP, manifest)
    const heard: string[] = []
    broker.onGrantsChanged(() => { throw new Error('Render frame was disposed before WebFrameMain could be accessed') })
    broker.onGrantsChanged((origin) => { heard.push(origin) })

    await grantChangedCapabilities(broker, APP, manifest, ['web.context'])

    expect((await broker.app.grants(APP)).some((held) => held.capability === 'web.context')).toBe(true)
    expect(heard).toEqual([APP])
    expect(log.mock.calls.flat().map(String).join(' ')).not.toContain('could not be granted')
  })
})

// `tcp.router` belongs to an integration: the install's grant call gives it to an integration's principal and never to a site, whatever manifest was registered for the site.
describe('grantChangedCapabilities -- tcp.router', () => {
  const manifest = manifestWith({ net: { tcp: { router: ['49152-65151'] } } })

  it('grants an integration the ports its declaration lists', async () => {
    const broker = createBroker(baseDeps())
    const node = integrationPrincipal('https://nodes.example', 'node') ?? ''
    await broker.registerApp(node, manifest)

    await grantChangedCapabilities(broker, node, manifest, ['tcp.router'])

    expect((await broker.app.grants(node)).map((held) => [held.capability, held.patterns])).toEqual([['tcp.router', ['49152-65151']]])
  })

  it('grants a site nothing, though the manifest registered for it declares the ports', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifest)

    await grantChangedCapabilities(broker, APP, manifest, ['tcp.router'])

    expect(await broker.app.grants(APP)).toEqual([])
  })
})
