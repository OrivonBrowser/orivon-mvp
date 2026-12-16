// Who a new registry row is: the fields a row takes from its description, or why the description cannot be a row. Split from
// `registry-edit.ts`, which adds the row and places it.
import type { IntegrationType } from '../contracts/index.js'
import { integrationPrincipal } from '../broker/policy/principal.js'
import { isReservedOrigin } from './reserved-origin.js'
import { declaredRowsOf, loadRowEntryId } from './load-rows.js'
import { fitsDeclaration } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'
import type { NewBuiltIn, NewEntry, RegistryRefusal } from './registry-edit.js'

/** `builtin:<name>`, or `builtin:std-<CODE>` for the module a standard code is defined by, whose codes are upper case. */
const BUILT_IN_ID = /^builtin:[a-z0-9][a-z0-9-]{0,79}$|^builtin:std-[A-Z0-9_]{1,96}$/
export const SHA256 = /^[0-9a-f]{64}$/

/** A bundled mark's id: lower case words, never a path or an address, so a row can only name a file the build ships. */
export const MARK_ID = /^[a-z0-9][a-z0-9-]{0,31}$/

type Identity = Pick<IntegrationEntry, 'id' | 'name' | 'builtIn'> &
Pick<Partial<IntegrationEntry>, 'principal' | 'origin' | 'declarationHash' | 'bundleHash' | 'declaration' | 'provides' | 'uses' | 'gateways' | 'library' | 'placeholder' | 'note' | 'icon' | 'provider' | 'engine' | 'place'>

/** The principal, origin and declaration of a built-in that runs a bundle the browser ships, or why they cannot be a row's. */
function hostedIdentity (hosted: NonNullable<NewBuiltIn['hosted']>): Pick<Identity, 'principal' | 'origin' | 'declarationHash' | 'bundleHash' | 'declaration'> | RegistryRefusal {
  const principal = integrationPrincipal(hosted.origin, hosted.declaration.id)
  if (principal === null) return 'invalid-principal'
  if (!SHA256.test(hosted.declarationHash)) return 'invalid-entry'
  return { principal, origin: hosted.origin, declarationHash: hosted.declarationHash, ...(hosted.bundleHash === undefined ? {} : { bundleHash: hosted.bundleHash }), declaration: hosted.declaration }
}

/** Who the new row is, or why it cannot be a row of this type and key. Only a built-in names a mark: an installed row's name and look are the site's. */
export function identityOf (input: NewEntry, type: IntegrationType): Identity | RegistryRefusal {
  if (input.builtIn) {
    if (!BUILT_IN_ID.test(input.id) || input.name.length === 0) return 'invalid-entry'
    if (input.icon !== undefined && !MARK_ID.test(input.icon)) return 'invalid-entry'
    const hosted = input.hosted === undefined ? undefined : hostedIdentity(input.hosted)
    if (typeof hosted === 'string') return hosted
    return {
      ...hosted,
      id: input.id,
      name: input.name,
      builtIn: true,
      ...(input.placeholder === true ? { placeholder: true as const } : {}),
      ...(input.engine === true ? { engine: true as const } : {}),
      ...(input.provides === undefined ? {} : { provides: input.provides }),
      ...(input.uses === undefined ? {} : { uses: input.uses }),
      ...(input.gateways === undefined ? {} : { gateways: input.gateways }),
      ...(input.library === undefined ? {} : { library: input.library }),
      ...(input.note === undefined ? {} : { note: input.note }),
      ...(input.icon === undefined ? {} : { icon: input.icon }),
      ...(input.provider === undefined ? {} : { provider: input.provider }),
      ...(input.place === undefined ? {} : { place: input.place })
    }
  }
  const { declaration, origin } = input
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null || isReservedOrigin(origin)) return 'invalid-principal'
  if (!SHA256.test(input.declarationHash)) return 'invalid-entry'
  if (input.row !== undefined) {
    const { record, id } = input.row
    const facts = declaredRowsOf(declaration).find((each) => each.record === record && each.rowId === id)
    if (facts === undefined || input.key !== record) return 'invalid-entry'
    return { id: loadRowEntryId(origin, declaration.id, record, id), name: facts.source, builtIn: false, principal, origin, declarationHash: input.declarationHash, declaration }
  }
  if (type !== 'tunnel' && !fitsDeclaration(declaration, input.key)) return 'invalid-entry'
  return { id: `${origin}#${declaration.id}`, name: declaration.name, builtIn: false, principal, origin, declarationHash: input.declarationHash, declaration }
}
