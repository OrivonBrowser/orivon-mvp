// An update that asks for nothing more moves at the standing look as it does at a reload: the same checked move (who publishes the site, the integrations tested over the
// new files in a host, the files pinned, then the records), with no question. What asks still asks: an Account or a Crypto whose files moved. A version refused at its tests
// leaves the earlier files pinned and is not fetched and tested again until other files are offered; a private session moves nothing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { PublisherRead } from '../../../integrations/publisher.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createIntegrationUpdates } from '../integration-updates.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { recordedHosting } from './check-hosting-rig.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, BOB, ens, updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const resolver: Integration = { type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces: ['.sol'], entry: 'resolver.html' } as Integration
const signer: Integration = { type: 'account', id: 'ledger', name: 'Ledger', entry: 'account.html', descriptors: [descriptor] }
const coins: Integration = { type: 'crypto', id: 'coins', name: 'Coins', entry: 'crypto.html', codes: ['XMR_0_1'] } as unknown as Integration
const principalOf = (id: string): Principal => integrationPrincipal(ORIGIN, id) ?? ''
const page = (file: string, words: string): Record<string, string> => ({ [file]: `<!doctype html><title>${words}</title>` })
const KEEP = 0

/** The site with one page integration added, a host that starts and answers as the standard says, then the site serving the same declaration and the same files. */
async function installed (declaration: Integration, file: string, publishes?: PublisherRead) {
  const made = start({ site: { integrations: [declaration], files: page(file, 'one') } })
  const nodes = recordedHosting((request, code) => conformanceStandIn(made.registry.view)(request.declaration, code) as ConformanceInvoke)
  const startNode = nodes.start
  const up = updatesRig(made, { nodes, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) })
  if (publishes !== undefined) up.publishes(publishes)
  const result = await up.runner.install({ hintedUrl: ORIGIN })
  expect(result).toMatchObject({ outcome: 'installed' })
  const first = await made.bundles.pinnedHash(ORIGIN)
  made.asked.length = 0
  startNode.mockClear()
  nodes.specs.length = 0
  nodes.ended.length = 0
  return { made, up, startNode, nodes, first }
}

const bundleOf = (made: Rig, id: string): string | undefined => made.integrations.grants.get(principalOf(id))?.bundleHash

describe('a version that asks for nothing more, at the standing look', () => {
  it('moves the files of an added integration with no question: tested in a host over the new files, pinned, recorded, the host stopped and started again', async () => {
    const { made, up, startNode, nodes, first } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', ids: [`${ORIGIN}#sol`] })

    expect(made.asked).toEqual([])
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).not.toBe(first)
    expect(bundleOf(made, 'sol')).toBe(moved)
    expect(made.integrations.grants.get(principalOf('sol'))?.version).toBe('1.0.1')
    expect(startNode).toHaveBeenCalledTimes(1)
    expect(startNode.mock.calls[0]?.[0]).toMatchObject({ origin: ORIGIN, bundleHash: moved })
    // The host it starts and ends is the test principal's: the installed integration's principal is never started, cleared or ended by the check.
    expect(nodes.specs.map((spec) => spec.principal)).toEqual([testPrincipal(ORIGIN, 'sol')])
    expect(nodes.ended).toEqual([testPrincipal(ORIGIN, 'sol'), testPrincipal(ORIGIN, 'sol')])
    expect(nodes.ended).not.toContain(principalOf('sol'))
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'resolver.html'))).toContain('two')
    expect(up.sleep).toHaveBeenCalledWith(principalOf('sol'))
    expect(up.relaunch).toHaveBeenCalled()
  })

  it('finds nothing to move once they are pinned: the next look tests nothing, and a reload says nothing changed', async () => {
    const { made, up, startNode } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    startNode.mockClear()

    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(await up.updates.reload(ORIGIN)).toEqual({ outcome: 'none', words: 'Nothing changed since the last load' })
    expect(startNode).not.toHaveBeenCalled()
    expect(made.asked).toEqual([])
  })

  it('takes the same publisher check as a reload: a name that changed hands stops the site and moves nothing', async () => {
    const { made, up, startNode, first } = await installed(resolver, 'resolver.html', ens(ALICE))
    up.publishes(ens(BOB))
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })

    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })

    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(made.integrations.grants.get(principalOf('sol'))?.stopped).toMatchObject({ reason: 'new-publisher' })
    expect(startNode).not.toHaveBeenCalled()
    expect(made.asked).toEqual([])
  })

  it.each([
    ['an Account', signer, 'account.html'],
    ['a Crypto', coins, 'crypto.html']
  ])('still asks first when the files of %s moved: Keep moves nothing, and the same files are not asked about again', async (_words, declaration, file) => {
    const { made, up, startNode, first } = await installed(declaration, file)
    made.serve({ version: '1.0.1', files: page(file, 'two') })
    made.script.press = KEEP

    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })

    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked)).toContain('Replaces the code that')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(startNode).not.toHaveBeenCalled()
  })

  it('asks before moving a declaration that changed in more than it takes away: Keep moves nothing and is not asked again, Update moves it', async () => {
    const { made, up, first } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', integrations: [{ ...resolver, name: 'Sol names, renamed' } as Integration], files: page('resolver.html', 'two') })
    made.script.press = KEEP

    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked)).toContain('Its name changes from Sol names to Sol names, renamed')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)

    up.updates.forgetAllKept()
    made.script.press = 1
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#sol`)?.declaration).toMatchObject({ name: 'Sol names, renamed' })
  })

  it('moves a declaration that only takes a permission away, with no question', async () => {
    const wide = { ...resolver, capabilities: { fs: { quotaBytes: 20 } } } as Integration
    const { made, up, first } = await installed(wide, 'resolver.html')
    made.serve({ version: '1.0.1', integrations: [resolver], files: page('resolver.html', 'two') })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(made.asked).toEqual([])
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
    expect(made.integrations.grants.get(principalOf('sol'))?.version).toBe('1.0.1')
  })

  it('moves nothing in a private session, which keeps the copy it started with', async () => {
    const { made, up, startNode, first } = await installed(resolver, 'resolver.html')
    const session = createIntegrationUpdates({ ...made.deps, integrations: { ...made.deps.integrations, privateSession: true }, nodes: { start: startNode }, skipRunnableGate: true, hosts: { sleep: up.sleep, end: up.end }, relaunch: up.relaunch, publisher: up.publisher, kept: createUpdateKept({ userData: undefined, log: () => {} }), paused: () => false }, createTurns())
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })

    expect(await session.check(ORIGIN)).toEqual({ outcome: 'none' })

    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(startNode).not.toHaveBeenCalled()
    expect(up.sleep).not.toHaveBeenCalled()
  })
})

describe('a version whose files fail their tests at the standing look', () => {
  it('keeps the earlier files pinned, tells the report once, and is not fetched and tested again until other files are offered', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const { made, up, startNode, first } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })
    startNode.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(bundleOf(made, 'sol')).toBe(first)
    expect(startNode).toHaveBeenCalledTimes(1)
    expect(made.asked).toEqual([])
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'update-not-applied' })
    expect(noted[0]?.summary).not.toContain(ORIGIN)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(startNode).toHaveBeenCalledTimes(1)
    expect(noted).toHaveLength(1)

    made.serve({ version: '1.0.2', files: page('resolver.html', 'three') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(startNode).toHaveBeenCalledTimes(2)
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
  })

  it('is moved by a reload, which the person asks for: the refused version is tried again', async () => {
    const { made, up, startNode, first } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })
    startNode.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(startNode).toHaveBeenCalledTimes(2)
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
  })

  it('is tried again at the next look when what failed was not the files: a host that would not stop', async () => {
    const { made, up, startNode, first } = await installed(resolver, 'resolver.html')
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })
    up.sleep.mockRejectedValueOnce(new Error('busy'))

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(startNode).toHaveBeenCalled()
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
  })
})

describe('files that a name nobody proved points at', () => {
  const at = (identity: string, pointersVerified: boolean): ContentAddress => ({ identity: `cid:${identity}`, type: 'ipfs', via: 'dnslink', pointersVerified })
  const first = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const second = 'bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'

  async function moved (publisher: PublisherRead, pointersVerified: boolean) {
    const content = { ...at(first, pointersVerified) }
    const made = start({ content, site: { integrations: [resolver], files: page('resolver.html', 'one') } })
    const up = updatesRig(made, { nodes: recordedHosting((request, code) => conformanceStandIn(made.registry.view)(request.declaration, code) as ConformanceInvoke), skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) })
    up.publishes(publisher)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    Object.assign(content, at(second, pointersVerified))
    made.serve({ version: '1.0.1', files: page('resolver.html', 'two') })
    const outcome = await up.updates.check(ORIGIN)
    return { outcome, unchanged: await made.bundles.pinnedHash(ORIGIN) === pinned }
  }

  it.each<[string, PublisherRead]>([
    ['a publisher nobody can read', { ok: true, publisher: { kind: 'unobservable' } }],
    ['a key that DNS names', { ok: true, publisher: { kind: 'dnslink', key: 'k51abc' } }]
  ])('are left for a version that asks, for %s', async (_name, publisher) => {
    expect(await moved(publisher, false)).toEqual({ outcome: { outcome: 'none' }, unchanged: true })
  })

  it('move when every pointer was verified, and for an address that is its own content', async () => {
    expect(await moved({ ok: true, publisher: { kind: 'unobservable' } }, true)).toMatchObject({ outcome: { outcome: 'updated' }, unchanged: false })
    expect(await moved({ ok: true, publisher: { kind: 'fixed' } }, false)).toMatchObject({ outcome: { outcome: 'updated' }, unchanged: false })
  })
})
