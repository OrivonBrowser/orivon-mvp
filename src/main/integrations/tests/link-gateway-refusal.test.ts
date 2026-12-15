import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration, NameGateway } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { gatewayRefusalOf, installedGatewayClaims } from '../gateway-claims.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { linkGatewayRefusalOf, linkGatewaysOf, linkHostRefusal } from '../link-gateway-refusal.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, builtIn, installed } from './support.js'

const FILES = { 'host.html': '<!doctype html><title>host</title>' }
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const link = (host: string, scheme = 'demo'): NameGateway => ({ host, namespace: `${scheme}:` })
const protocolWith = (hosts: readonly string[], over: Record<string, unknown> = {}): Integration =>
  ({ type: 'protocol', id: 'demo', name: 'Demo pages', hosting: 'page', entry: 'host.html', schemes: ['demo'], gateways: hosts.map((host) => link(host)), ...over }) as Integration
const resolverWith = (hosts: readonly string[], over: Record<string, unknown> = {}): Integration =>
  ({ type: 'name-resolution', id: 'names', name: 'Demo names', namespaces: ['.demo'], entry: 'resolver.html', gateways: hosts.map((host) => ({ host, namespace: '.demo' })), ...over }) as Integration

/** A site that offers `integrations`, and a runner over a registry whose browser row lists `eth.limo` and `eth.link`. */
function install (integrations: readonly Integration[]): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations, files: { ...FILES, 'resolver.html': '<!doctype html><title>resolver</title>' } } })
  rigs.push(made)
  made.integrations.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { gateways: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }] })])
  const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const refusalOf = (result: InstallRunResult): { readonly code: string, readonly words: string } | undefined => {
  const first = result.outcome === 'refused' ? result.refusals[0] : undefined
  return first === undefined ? undefined : { code: first.code, words: first.words }
}

describe('the link hosts a protocol integration may list', () => {
  it.each([
    ['a host the browser lists', 'eth.limo', 'the browser lists it already'],
    ['a host under one the browser lists, which the public suffix list holds too', 'names.eth.link', 'it is under a host the browser lists'],
    ['a host under Orivon\'s own', 'gateway.orivon', 'it is under .orivon or .localhost, which only Orivon or this computer answers'],
    ['a host deep under Orivon\'s own', 'a.b.gateway.orivon', 'it is under .orivon or .localhost, which only Orivon or this computer answers'],
    ['a host under localhost', 'gateway.localhost', 'it is under .orivon or .localhost, which only Orivon or this computer answers'],
    ['a host deep under localhost', 'a.gateway.localhost', 'it is under .orivon or .localhost, which only Orivon or this computer answers']
  ])('refuses the whole install, with nothing written and nobody asked, for %s', async (_what, host, words) => {
    const { made, run } = install([protocolWith([host])])
    const result = await run()
    expect(refusalOf(result)).toEqual({ code: 'gateway-declaration', words: `Demo pages was not added. Its gateway ${host} is refused: ${words}.` })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(made.asked).toEqual([])
  })

  it.each([
    ['a public suffix of ICANN', 'co.uk'],
    ['a private public suffix', 'github.io'],
    ['a private public suffix a content gateway serves every address under', 'ipfs.dweb.link']
  ])('adds a protocol whose link host is %s, and asks nothing about it: where a person sends others is the integration\'s choice', async (_what, host) => {
    const { made, run } = install([protocolWith([host])])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toMatchObject({ gateways: [link(host)] })
    expect(made.integrations.grants.list().flatMap((record) => record.grants.map((item) => item.id))).not.toContain('name-gateways')
    expect(JSON.stringify(made.asked)).not.toContain(host)
  })

  it.each([
    ['equal to', 'names.example', 'names.example', 'First names lists it already'],
    ['under', 'sub.names.example', 'names.example', 'it is under a host First names lists'],
    ['over', 'example.net', 'x.example.net', 'a host First names lists is under it']
  ])('refuses a host %s one a name resolver installed on this computer lists', async (_how, host, listed, words) => {
    const { made, run } = install([protocolWith([host])])
    const first = resolverWith([listed], { id: 'first', name: 'First names' })
    expect(made.integrations.change((rows) => add(rows, installed(first, '.demo', OTHER_ORIGIN))).ok).toBe(true)
    expect(refusalOf(await run())).toEqual({ code: 'gateway-declaration', words: `Demo pages was not added. Its gateway ${host} is refused: ${words}.` })
    expect(made.asked).toEqual([])
  })

  it('accepts the two hosts the IPFS package declares for its links, so the package installs where a browser ships it', () => {
    expect(linkGatewayRefusalOf(IPFS_DECLARATION, [{ host: 'eth.limo', by: 'the browser' }, { host: 'eth.link', by: 'the browser' }])).toBeUndefined()
  })

  it('refuses a host a name resolver of the same site lists, when the resolver is checked before it', async () => {
    const { run } = install([resolverWith(['gateway.example']), protocolWith(['gateway.example'])])
    expect(refusalOf(await run())).toEqual({ code: 'gateway-declaration', words: 'Demo pages was not added. Its gateway gateway.example is refused: Demo names lists it already.' })
  })

  it('claims nothing: two protocol integrations, of one site or of two, list the same host and both are added, and a resolver installed after may list it', async () => {
    const { made, run } = install([protocolWith(['gateway.example']), protocolWith(['gateway.example'], { id: 'second', name: 'Second pages', schemes: ['second'], gateways: [link('gateway.example', 'second')] })])
    const earlier = protocolWith(['gateway.example', 'sub.gateway.example'], { id: 'earlier', name: 'Earlier pages', schemes: ['earlier'], gateways: [link('gateway.example', 'earlier'), link('sub.gateway.example', 'earlier')] })
    expect(made.integrations.change((rows) => add(rows, installed(earlier, 'earlier', OTHER_ORIGIN))).ok).toBe(true)
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`, `${ORIGIN}#second`] })
    const resolver = resolverWith(['gateway.example'], { id: 'later', name: 'Later names' })
    expect(gatewayRefusalOf(resolver, installedGatewayClaims(made.integrations.entries(), new Set()))).toBeUndefined()
  })

  it('adds a protocol whose hosts overlap nobody, and asks nothing about them: no row of the question names a host', async () => {
    const { made, run } = install([protocolWith(['gateway.example', 'mirror.example.net'])])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toMatchObject({ gateways: [link('gateway.example'), link('mirror.example.net')] })
    expect(made.integrations.grants.list().flatMap((record) => record.grants.map((item) => item.id))).not.toContain('name-gateways')
    expect(JSON.stringify(made.asked)).not.toContain('gateway.example')
  })

  it('holds the other types to the resolver\'s rule alone: a link check reads none of theirs', () => {
    expect(linkGatewaysOf(resolverWith(['gateway.example']))).toEqual([])
    expect(linkGatewaysOf(undefined)).toEqual([])
    expect(linkGatewaysOf(protocolWith(['gateway.example']))).toEqual([link('gateway.example')])
    expect(linkGatewayRefusalOf(resolverWith(['gateway.orivon']), [])).toBeUndefined()
  })

  it('leaves the claims of a name resolver as they were: a protocol\'s link hosts are never among the hosts a later install is refused against', () => {
    const made = createRig({ site: { integrations: [], files: FILES } })
    rigs.push(made)
    expect(made.integrations.change((entries) => add(entries, installed(protocolWith(['gateway.example']), 'demo'))).ok).toBe(true)
    expect(installedGatewayClaims(made.integrations.entries(), new Set())).toEqual([])
  })
})

describe('linkHostRefusal', () => {
  it('names the host\'s own fault before any overlap, and nothing for a host that has none', () => {
    expect(linkHostRefusal('gateway.orivon', [{ host: 'gateway.orivon', by: 'the browser' }])).toEqual({ kind: 'reserved' })
    expect(linkHostRefusal('gateway.example', [{ host: 'example.org', by: 'Other' }])).toBeUndefined()
    expect(linkHostRefusal('gateway.example')).toBeUndefined()
    expect(linkHostRefusal('co.uk')).toBeUndefined()
    expect(linkHostRefusal('github.io')).toBeUndefined()
    expect(linkHostRefusal('ipfs.dweb.link', [{ host: 'eth.link', by: 'the browser' }])).toBeUndefined()
    expect(linkHostRefusal('names.eth.link', [{ host: 'eth.link', by: 'the browser' }])).toEqual({ kind: 'under', by: 'the browser' })
    expect(linkHostRefusal('a.example', [{ host: 'example', by: 'Other' }])).toEqual({ kind: 'under', by: 'Other' })
    expect(linkHostRefusal('notorivon.example')).toBeUndefined()
    expect(linkHostRefusal('orivon.example')).toBeUndefined()
    expect(linkHostRefusal('x.localhost.example')).toBeUndefined()
  })
})
