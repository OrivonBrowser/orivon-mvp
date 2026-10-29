// The calculator node's sites (test/apps/integrations/component-node/) against the checks an install makes of them: the good site
// is a node that can be added, the bad site's vectors fail against the component the way the install is to find out.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { COMPONENT_BAD_NODE_SITE, COMPONENT_NODE_MODULE, COMPONENT_NODE_SITE, COMPONENT_NODE_STANDARD, componentNodeCode, componentNodeIntegrations, componentNodeSiteFiles, componentNodeStandard } from '../../../../test/apps/integrations/component-node/site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { runConformance } from '../../../standards/conformance.js'
import { validateModule } from '../../../standards/validate-module.js'
import { checkComponent } from '../component-checks.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { checkStandard } from '../conformance-at-install.js'
import { buildInstallPlan } from '../install-plan.js'
import { manifestRead, planDeps, standardsWith } from './plan-support.js'

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const originOf = (site: string): string => `https://${site}`
const filesOf = (site: string, wrong: boolean): BundleFiles => {
  const files = componentNodeSiteFiles({ site, wrong })
  return { origin: originOf(site), read: async (path) => {
    const bytes = files[path.replace(/^\//, '')]
    return typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  } }
}

/** What the component does with each function the standard names, as the committed binary does. */
const arithmetic = async (fn: string, args: readonly unknown[]): Promise<unknown> => {
  const [left, right] = args as [number, number]
  if (fn === 'add') return left + right
  if (fn === 'multiply') return left * right
  if (right === 0) throw Object.assign(new Error('zero divisor'), { code: 'invalid' })
  return left / right
}

describe.each([[COMPONENT_NODE_SITE, false], [COMPONENT_BAD_NODE_SITE, true]] as const)('the calculator node site %s', (site, wrong) => {
  const origin = originOf(site)
  const declarations = componentNodeIntegrations({ site, wrong }) as unknown as Integration[]
  const [standard, node] = declarations as [Integration, Integration]

  it('is a manifest this build reads, with a standard and a network node that runs as a component and provides its code', () => {
    const manifest = JSON.parse(componentNodeSiteFiles({ site, wrong })['.well-known/orivon.json'] as string) as { integrations: unknown[], assets: string[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(declarations.map((declaration) => declaration.type)).toEqual(['standard', 'network-node'])
    expect(node).toMatchObject({ hosting: 'component', codes: [componentNodeCode(site)], module: COMPONENT_NODE_MODULE })
    expect(manifest.assets).toEqual(expect.arrayContaining([COMPONENT_NODE_MODULE, COMPONENT_NODE_STANDARD, 'logic/component-logic.p2/component-logic.js']))
  })

  it('states the hashes of the bytes it ships', () => {
    expect((standard as { hash: string }).hash).toBe(sha256(componentNodeStandard(site, wrong)))
    expect((node as { hash: string }).hash).toBe(sha256(componentNodeSiteFiles({ site, wrong })[COMPONENT_NODE_MODULE] as Uint8Array))
  })

  it('has a standard that validates, is the file its declaration names, and is a network node\'s', async () => {
    const result = validateModule(JSON.parse(new TextDecoder().decode(componentNodeStandard(site, wrong))))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(result.module).toMatchObject({ code: componentNodeCode(site), kind: 'network-node' })
    const checked = await checkStandard(standard as never, { files: filesOf(site, wrong), registry: standardsWith([]).view })
    expect(checked.ok).toBe(true)
  })

  it('passes the checks an install makes of a component that may be given the network, which it never uses', async () => {
    expect(await checkComponent(node, filesOf(site, wrong), true)).toBeUndefined()
  })

  it('is a node an install plan lets in, with the module and its glue as the files it needs', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead(declarations, origin)).deps, { hintedUrl: origin })
    if (!result.ok) throw new Error(result.refusal.words)
    expect(result.plan.items.map((item) => item.refusals.map((refusal) => refusal.code))).toEqual([[], []])
    expect(result.plan.items[1]?.files).toEqual([COMPONENT_NODE_MODULE, 'logic/component-logic.p2/component-logic.js'])
  })

  it(wrong ? 'states answers the component does not give: two of its three tests fail' : 'states what the component gives: its three tests pass, two of them on a value', async () => {
    const result = validateModule(JSON.parse(new TextDecoder().decode(componentNodeStandard(site, wrong))))
    if (!result.ok) throw new Error(result.errors.join('; '))
    const report = await runConformance(result.module, arithmetic)
    expect(report).toEqual(wrong ? { passed: 1, answered: 0, ran: 3, skipped: 0, failed: [{ fn: 'add', reason: 'answered 42, expected 43' }, { fn: 'multiply', reason: 'answered 42, expected 43' }] } : { passed: 3, answered: 2, ran: 3, skipped: 0, failed: [] })
  })
})
