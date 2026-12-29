// The install question lists each capability kind a declaration lists, and accepting it writes the broker's ledger under the integration's
// principal: registered from the declaration, granted exactly the declared patterns, held nowhere in the integration's record. A cancelled
// question and a write that fails leave none of it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { offerCapability } from '../../consent/capability-row.js'
import { CANCEL } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import { principalManifest } from '../principal-manifest.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const CAPABILITIES = { net: { tcp: { connect: ['api.example:443'] } }, secrets: {} }
const resolver = (over: Record<string, unknown> = {}): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces: ['.sol'], entry: 'resolver.html', capabilities: CAPABILITIES, ...over }) as Integration
const principal = integrationPrincipal(ORIGIN, 'sol') ?? ''
const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }

function start (declaration: Integration): { made: Rig, install: () => ReturnType<ReturnType<typeof createInstallRunner>['install']> } {
  const made = createRig({ site: { integrations: [declaration], files: FILES } })
  rigs.push(made)
  const runner = createInstallRunner({ ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, install: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const heldKinds = async (made: Rig): Promise<string[]> => (await made.broker.app.grants(principal)).map((grant) => grant.capability).sort()

describe('the install of a declaration that lists capabilities', () => {
  it('asks one row for each kind in a site\'s words, then registers the principal and grants exactly the declared patterns', async () => {
    const { made, install } = start(resolver())
    expect(await install()).toMatchObject({ outcome: 'installed' })
    const messages = (made.asked[0]?.choices ?? []).map((choice) => choice.message)
    for (const kind of ['tcp.connect', 'secrets'] as const) expect(messages).toContain(offerCapability(principalManifest(resolver(), '1.0.0'), kind)?.message)
    expect(await heldKinds(made)).toEqual(['secrets', 'tcp.connect'])
    expect(made.broker.app.grantedPatternsSync(principal, 'tcp.connect')).toEqual(['api.example:443'])
    expect(made.broker.app.isRegisteredSync(principal)).toBe(true)
    // What the ledger holds is not the record's, and the site that offers the integration holds nothing of it.
    expect(made.integrations.grants.get(principal)?.grants.some((grant) => grant.id.startsWith('capability:'))).toBe(false)
    expect(await made.broker.app.grants(ORIGIN)).toEqual([])
  })

  it('grants nothing, and registers nothing, when the person does not press Add', async () => {
    const { made, install } = start(resolver())
    made.script.press = CANCEL
    expect(await install()).toEqual({ outcome: 'cancelled' })
    expect(await heldKinds(made)).toEqual([])
    expect(made.broker.app.isRegisteredSync(principal)).toBe(false)
  })

  it('takes the grants back when a later write of the install fails', async () => {
    const { made, install } = start(resolver())
    vi.spyOn(made.integrations.grants, 'put').mockImplementation(() => { throw new Error('disk full') })
    expect(await install()).toMatchObject({ outcome: 'refused' })
    expect(await heldKinds(made)).toEqual([])
    expect(made.broker.app.isRegisteredSync(principal)).toBe(false)
  })

  it('registers and grants nothing for a declaration that lists no capabilities', async () => {
    const { made, install } = start(resolver({ capabilities: undefined }))
    expect(await install()).toMatchObject({ outcome: 'installed' })
    expect(await heldKinds(made)).toEqual([])
    expect(made.broker.app.isRegisteredSync(principal)).toBe(false)
  })
})
