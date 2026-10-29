// The committed echo network component's sites (test/apps/integrations/echo-net-component/) against the checks an install makes of them.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { echoNetFiles, echoNetIntegrations, echoNetSiteFiles } from '../../../../test/apps/integrations/echo-net-component/site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { validateModule } from '../../../standards/validate-module.js'
import { ECHO_FILES } from '../../../shim/worker/tests/support/echo-net.js'
import { checkComponent } from '../component-checks.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { checkStandard } from '../conformance-at-install.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import { REACH_CLASS_BY_TYPE } from '../reach-tables.js'
import { manifestRead, planDeps, standardsWith } from './plan-support.js'

const ORIGIN = 'https://echo-net-component.eth'
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const nodeSite = echoNetSiteFiles()
const nodes = echoNetIntegrations('node') as unknown as Integration[]
const [standard, first, second] = nodes as [Integration, Integration, Integration]
const [logicStandard, logic] = echoNetIntegrations('logic') as unknown as [Integration, Integration]
const bundle = (origin = ORIGIN): BundleFiles => ({ origin, read: async (path) => echoNetFiles()[path.replace(/^\//, '')] })
const context = (origin: string): Parameters<typeof checkDeclaration>[1] => ({ origin, entries: [], standards: standardsWith([]), revocationFor: () => undefined, skipRunnableGate: true })
const egressOf = (declaration: Integration): boolean => REACH_CLASS_BY_TYPE[declaration.type] === 'egress'

describe('the echo network component\'s sites', () => {
  it('is a manifest this build reads, with a standard and two nodes that provide it from one component', () => {
    const manifest = JSON.parse(nodeSite['.well-known/orivon.json'] as string) as { integrations: unknown[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(nodes.map((declaration) => declaration.type)).toEqual(['standard', 'network-node', 'network-node'])
    expect(first).toMatchObject({ hosting: 'component', codes: ['ECHO_NET_0_1@echo-net-component.eth'], module: 'node/echo-net-component.wasm' })
    expect((second as { module: string }).module).toBe((first as { module: string }).module)
  })

  it('lists every file it ships as an asset, so an install fetches the glue and each core module beside the module', () => {
    const manifest = JSON.parse(nodeSite['.well-known/orivon.json'] as string) as { assets: string[] }
    expect(manifest.assets.sort()).toEqual(Object.keys(echoNetFiles()).sort())
    expect(manifest.assets).toEqual(expect.arrayContaining(['node/echo-net-component.wasm', 'node/echo-net-component.p2/echo-net-component.js']))
  })

  it('states the hashes of the bytes it ships', () => {
    expect((first as { hash: string }).hash).toBe(sha256(readFileSync(join(ECHO_FILES, 'node', 'echo-net-component.wasm'))))
    expect((standard as { hash: string }).hash).toBe(sha256(readFileSync(join(ECHO_FILES, 'standards', 'echo-net-0-1.json'))))
  })

  it('lists in BUILD.md the SHA-256 of every file it ships', () => {
    const build = readFileSync(join(ECHO_FILES, '..', 'BUILD.md'), 'utf8')
    const listed = Object.fromEntries([...build.matchAll(/^\| `([^`]+)`[^|]*\| `([0-9a-f]{64})` \|$/gm)].map((row) => [row[1], row[2]]))
    expect(Object.fromEntries(Object.entries(echoNetFiles()).map(([path, bytes]) => [path, sha256(bytes)]))).toEqual(listed)
  })

  it('defines a network standard whose functions name each one the component implements', () => {
    const result = validateModule(JSON.parse(readFileSync(join(ECHO_FILES, 'standards', 'echo-net-0-1.json'), 'utf8')))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(result.module).toMatchObject({ code: 'ECHO_NET_0_1@echo-net-component.eth', kind: 'network-node' })
    expect(Object.keys(result.module.functions).sort()).toEqual(['bind', 'datagram', 'echo', 'get', 'hold', 'probe', 'put', 'resolve'])
  })

  it('passes the checks an install makes: the standard is the file it names, and the node is a reactor that may name sockets', async () => {
    const checked = await checkStandard(standard as never, { files: bundle(), registry: standardsWith([]).view })
    expect(checked.ok).toBe(true)
    expect(egressOf(first)).toBe(true)
    expect(await checkComponent(first, bundle(), egressOf(first))).toBeUndefined()
    expect(await checkComponent(second, bundle(), egressOf(second))).toBeUndefined()
  })

  it('refuses the same component declared as a logic integration, naming the socket it asks for', async () => {
    expect(egressOf(logic)).toBe(false)
    const refused = await checkComponent(logic, bundle(), egressOf(logic))
    expect(refused).toMatchObject({ code: 'glue-refused' })
    expect(refused?.words).toMatch(/wasi:sockets\/tcp/)
    expect((await checkComponent(first, bundle(), false))?.code).toBe('glue-refused')
  })

  it('has its standards accepted from their own .eth names and refused from any other', () => {
    expect(checkDeclaration(standard, context(ORIGIN))).toEqual([])
    expect(checkDeclaration(logicStandard, context('https://echo-logic-net.eth'))).toEqual([])
    for (const other of ['https://other.eth', 'https://echo-net-component.example', 'https://sub.echo-net-component.eth']) {
      expect(checkDeclaration(standard, context(other)).map((refusal) => refusal.code)).toContain('foreign-definer')
    }
  })

  it('plans each node with its module and its glue as the files it needs at run time', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead(nodes, ORIGIN)).deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    const node = result.plan.items.find((item) => item.declaration.id === 'echo')
    expect(node?.files).toEqual(['node/echo-net-component.wasm', 'node/echo-net-component.p2/echo-net-component.js'])
    // The install gate stays shut on a component node; only the test build's install seam skips it.
    expect(node?.refusals.map((refusal) => refusal.code)).toEqual(['not-runnable'])
  })
})
