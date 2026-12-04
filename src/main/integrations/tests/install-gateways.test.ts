import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration, NameGateway } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { NAMESPACE, resolverOf } from './name-call-world.js'
import { OTHER_ORIGIN, builtIn, installed } from './support.js'

const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const gateway = (host: string): NameGateway => ({ host, namespace: NAMESPACE })
const resolverWith = (hosts: readonly string[], over: Partial<Integration> = {}): Integration => ({ ...resolverOf(undefined, over as never), gateways: hosts.map(gateway), entry: 'resolver.html' }) as Integration

/** A site that offers `integrations`, and a runner that can reach a page resolver. */
function install (integrations: readonly Integration[]): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations, files: FILES } })
  rigs.push(made)
  made.integrations.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { gateways: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }] })])
  const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const refusalOf = (result: InstallRunResult): { readonly code: string, readonly words: string } | undefined => {
  const first = result.outcome === 'refused' ? result.refusals[0] : undefined
  return first === undefined ? undefined : { code: first.code, words: first.words }
}

/** Nothing of the install is left, and nobody was asked. */
function expectUntouched (made: Rig): void {
  expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  expect(made.integrations.grants.list()).toEqual([])
  expect(made.asked).toEqual([])
}

describe('adding a name resolver that lists gateways', () => {
  it.each([
    ['a public suffix of ICANN', 'co.uk', 'it is a public suffix, so every site under it would be a gateway'],
    ['a private public suffix', 'github.io', 'it is a public suffix, so every site under it would be a gateway'],
    ['a host the browser lists', 'eth.limo', 'the browser lists it already'],
    ['a host under one the browser lists, which the public suffix list holds too', 'names.eth.link', 'it is a public suffix, so every site under it would be a gateway']
  ])('refuses the whole install, with nothing written and nobody asked, for %s', async (_what, host, words) => {
    const { made, run } = install([resolverWith([host])])
    const result = await run()
    expect(refusalOf(result)?.code).toBe('gateway-declaration')
    expect(refusalOf(result)?.words).toBe(`Demo names was not added. Its gateway ${host} is refused: ${words}.`)
    expectUntouched(made)
  })

  it('refuses on the first of several hosts that may not be listed, and none of the others is written', async () => {
    const { made, run } = install([resolverWith(['example.org', 'eth.limo'])])
    expect(refusalOf(await run())?.words).toContain('Its gateway eth.limo is refused: the browser lists it already')
    expectUntouched(made)
  })

  it('refuses a host another site\'s installed integration lists, under it or over it, and keeps the installed one as it was', async () => {
    for (const host of ['names.example', 'alice.names.example', 'sub.alice.names.example']) {
      const { made, run } = install([resolverWith([host])])
      const first = resolverWith(['alice.names.example'], { id: 'first', name: 'First names' })
      expect(made.integrations.change((rows) => add(rows, installed(first, NAMESPACE, OTHER_ORIGIN))).ok).toBe(true)
      const refusal = refusalOf(await run())
      expect(refusal?.code, host).toBe('gateway-declaration')
      expect(refusal?.words, host).toMatch(/^Demo names was not added\. Its gateway .+ is refused: (First names lists it already|it is under a host First names lists|a host First names lists is under it)\.$/)
      expect(made.asked).toEqual([])
      expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${OTHER_ORIGIN}#first`])
    }
  })

  it('refuses a second integration of the same site that lists a host the first lists, and names the first', async () => {
    const { made, run } = install([resolverWith(['names.example']), resolverWith(['names.example'], { id: 'second', name: 'Second names' })])
    expect(refusalOf(await run())).toEqual({ code: 'gateway-declaration', words: 'Second names was not added. Its gateway names.example is refused: Demo names lists it already.' })
    expectUntouched(made)
  })

  it('adds a resolver whose gateways overlap nobody, and one that lists none', async () => {
    const { made, run } = install([resolverWith(['names.example', 'sol.example.net'])])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toMatchObject({ gateways: [gateway('names.example'), gateway('sol.example.net')] })
    const none = install([{ ...resolverOf(undefined), entry: 'resolver.html' } as Integration])
    expect(await none.run()).toMatchObject({ outcome: 'installed' })
  })
})
