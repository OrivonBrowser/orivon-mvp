// Who may define a code, and which codes an integration of a type may provide.
import type { Integration, IntegrationType } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { mayDefine, parseStandardCode, satisfiesCode } from '../../broker/policy/standard-code.js'
import type { ModuleKind } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { OFFICIAL_MODULE_SHA256 } from '../../standards/official/index.js'
import { registryIdOf } from './cycle-check.js'
import { bareCode, coreAnswered, foreignDefiner, officialCode, revokedCode, wrongKind } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'

/** The kind of module that defines the codes a type provides; an address list lists crypto codes without providing them. */
const KIND_BY_TYPE: Readonly<Partial<Record<IntegrationType, ModuleKind>>> = {
  crypto: 'crypto',
  'address-list': 'crypto',
  'network-node': 'network-node',
  'name-resolution': 'name-resolution',
  'web3-score': 'web3-score',
  'data-gathering': 'data-gathering',
  account: 'account',
  payment: 'payment',
  protocol: 'protocol',
  'link-scheme': 'link-scheme'
}

/**
 * The kinds whose browser-only module the browser itself calls on an integration of that type: the wallet asks an Account, the payments ask a facilitator
 * and a network node (what a swap is made at, a vault is read from), a load asks a protocol and a link the person follows asks a link scheme that opens payments, and no page can. A network node that provides one is asked for
 * the grant `browser-calls` (`browser-calls.ts`).
 */
const CALLED_BY_THE_BROWSER: ReadonlySet<ModuleKind> = new Set(['account', 'payment', 'protocol', 'network-node', 'link-scheme'])

/** The code a standard defines is the site's own only when it names the site as its definer. */
function definitionRefusal (code: string, origin: string): Refusal | null {
  if (mayDefine(code, { official: false, host: origin })) return null
  const definer = parseStandardCode(code)?.definer
  const host = URL.canParse(origin) ? new URL(origin).hostname : origin
  if (definer !== undefined) return foreignDefiner(code, definer, host)
  return Object.hasOwn(OFFICIAL_MODULE_SHA256, code) ? officialCode(code) : bareCode(code, host)
}

/** Whether no integration may answer any part of the code: the module is the core's or the browser's alone, or every group it covers is the core's. */
function answeredByCore (view: StandardRegistryView, code: string): boolean {
  const kind = view.lookup(code)?.kind
  if (view.isCoreAnswered(code) || (view.isBrowserOnly(code) && !(kind !== undefined && CALLED_BY_THE_BROWSER.has(kind)))) return true
  const groups = view.groupsFor(code)
  return groups.length > 0 && groups.every((group) => view.isCoreAnswered(code, group))
}

export function governanceRefusals (declaration: Integration, origin: string, view: StandardRegistryView): readonly Refusal[] {
  const refusals: Refusal[] = []
  if (declaration.type === 'standard') {
    const refused = definitionRefusal(declaration.code, origin)
    if (refused !== null) refusals.push(refused)
  }
  const expected = KIND_BY_TYPE[declaration.type]
  const listed = declaration.type === 'address-list' ? declaration.codes : providesOf(declaration)
  for (const code of listed) {
    if (declaration.type !== 'address-list' && answeredByCore(view, code)) {
      refusals.push(coreAnswered(code))
      continue
    }
    const kind = view.lookup(code)?.kind
    if (kind !== undefined && expected !== undefined && kind !== expected) refusals.push(wrongKind(declaration.type, code, kind))
  }
  return refusals
}

/**
 * A standard whose definition is not in the live registry (Orivon turned it off, or it could not be restored) stays listed with
 * the grants on its code, so a newer list can turn it back on. A new declaration of a code its grants cover (the same code, a
 * higher or lower minor at MAJOR 1 or above, a profile) would meet those grants and answer them without a question, so it is
 * refused while that row is installed; removing the row forgets the grants. A row of the same id is the same integration, not a
 * new definition.
 */
export function redefinitionRefusals (declaration: Integration, origin: string, entries: readonly IntegrationEntry[], view: StandardRegistryView): readonly Refusal[] {
  if (declaration.type !== 'standard') return []
  const own = registryIdOf(origin, declaration)
  const held = entries.some((row) => {
    if (row.id === own || row.declaration?.type !== 'standard') return false
    const code = row.declaration.code
    if (!satisfiesCode(code, declaration.code) && !satisfiesCode(declaration.code, code)) return false
    return view.lookup(code)?.code !== code
  })
  return held ? [revokedCode(declaration.code)] : []
}
