import { describe, expect, it } from 'vitest'
import type { Integration, NameResolutionIntegration } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { ConformanceDeps } from '../conformance-at-install.js'
import { checkItem } from '../item-checks.js'
import type { NodeStart, StartedNode } from '../node-hosting.js'

const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])

const resolver = (over: Partial<NameResolutionIntegration> = {}): NameResolutionIntegration =>
  ({ type: 'name-resolution', id: 'alt-names', name: 'Alt names', namespaces: ['.alt'], codes: ['NAMES_0_1', 'NAMES_0_2'], entry: 'resolver.html', ...over })

const withoutEntry = (): Omit<NameResolutionIntegration, 'entry'> => { const { entry: _entry, ...rest } = resolver(); return rest }

/** What the page of a resolver does with a call: refuse it as the standard says, or answer it whatever it is asked. */
type Page = 'refuses-what-is-invalid' | 'answers-everything'

const refusing = (): never => { throw Object.assign(new Error('invalid'), { code: 'invalid' }) }

function hostOf (page: Page, started: string[], ended: string[]): (declaration: NodeStart['declaration']) => Promise<StartedNode> {
  return async (declaration) => {
    started.push(declaration.id)
    return {
      ok: true,
      invokeFor: () => async () => page === 'refuses-what-is-invalid' ? refusing() : { ownerDefault: null, records: [] },
      end: async () => { ended.push(declaration.id) }
    }
  }
}

/** An ordinary build: nothing answers the vectors of a code except the host an install starts (`invokeFor` is unset). */
const ordinaryBuild = (over: Partial<ConformanceDeps>): Parameters<typeof checkItem>[1] => ({
  provider: { fetchJson: async () => ({ kind: 'missing' }) as never, isDevEthName: () => false },
  conformance: { files: { origin: 'https://names.example', read: async () => undefined }, registry, ...over }
})

describe('checkItem for a name resolver run as a page or a component', () => {
  it('tests a resolver hosted as a page through its host, and does not refuse it as not runnable', async () => {
    const started: string[] = []
    const ended: string[] = []
    const checked = await checkItem(resolver(), ordinaryBuild({ startNode: hostOf('refuses-what-is-invalid', started, ended) }))
    expect(checked).toMatchObject({ ok: true })
    expect(checked.ok && checked.conformance?.ran).toBeGreaterThan(0)
    expect(checked.ok && checked.conformance?.failed).toEqual([])
    expect(started).toEqual(['alt-names'])
    expect(ended).toEqual(['alt-names'])
  })

  it('tests a resolver hosted as a component through its host as well', async () => {
    const started: string[] = []
    const checked = await checkItem({ ...withoutEntry(), hosting: 'component', module: 'resolver.wasm', hash: 'a'.repeat(64) }, ordinaryBuild({ startNode: hostOf('refuses-what-is-invalid', started, []) }))
    expect(checked).toMatchObject({ ok: true })
    expect(started).toEqual(['alt-names'])
  })

  it('refuses a resolver whose page answers what the standard says to refuse, as one that failed its tests and not as not runnable', async () => {
    const ended: string[] = []
    const checked = await checkItem(resolver(), ordinaryBuild({ startNode: hostOf('answers-everything', [], ended) }))
    expect(checked).toMatchObject({ ok: false, refusal: { code: 'conformance-failed' } })
    expect(ended).toEqual(['alt-names'])
  })

  it('refuses a resolver whose host cannot be started as not started, and one in a build with no way to start it as not tested', async () => {
    const notStarted = await checkItem(resolver(), ordinaryBuild({ startNode: async () => ({ ok: false, reason: 'no host' }) }))
    expect(notStarted).toMatchObject({ ok: false, refusal: { code: 'node-not-started', detail: 'its host did not start: no host' } })
    const noHost = await checkItem(resolver(), ordinaryBuild({}))
    expect(noHost).toMatchObject({ ok: false, refusal: { code: 'node-unchecked' } })
  })

  it('tests the host the install starts and not the stand-in a test build supplies', async () => {
    const standIn = (): never => { throw new Error('the stand-in answered a vector the host should have') }
    const checked = await checkItem(resolver({ id: 'beside' }), ordinaryBuild({ invokeFor: standIn, startNode: hostOf('answers-everything', [], []) }))
    expect(checked).toMatchObject({ ok: false, refusal: { code: 'conformance-failed' } })
  })

  it('starts no host for a resolver that is neither a page nor a component', async () => {
    const started: string[] = []
    const asData: Integration = { ...withoutEntry(), hosting: 'data' }
    await checkItem(asData, ordinaryBuild({ startNode: hostOf('refuses-what-is-invalid', started, []) }))
    expect(started).toEqual([])
  })
})
