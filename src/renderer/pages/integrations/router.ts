// Which place an address names, below the section's path (`/integrations`, section-path.ts): nothing is the index of the
// section's places, `/type/<type>` a type's list, `/entry/<id>` one integration, `/packages` every package, `/package/<name>` one package's
// Info, `/health`, `/loading` and `/unpacked` (`/models` opens Nodes with the model code chosen); under `/type/extension`, the details of an extension and its keyboard shortcuts;
// `/type/network-node?code=<code>`, the Nodes page with that code chosen; `/type/link-scheme?scheme=<scheme>`, the Link
// schemes page with that scheme chosen; and `/type/name-resolution?ending=<.ending>`, Name resolution with that ending chosen. Pure.
import { INTEGRATION_TYPES } from '../../../contracts/integrations.js'
import type { IntegrationType } from '../../../contracts/integrations.js'
import { isPackageName } from '../../../integrations/package-name.js'
import { SECTION_PATH } from './section-path.js'
import { pathFor as extensionPathFor, placeFor as extensionPlaceFor } from './types/extensions/router.js'
import type { Place as ExtensionPlace } from './types/extensions/router.js'

export type Place =
  /** The list of the section's places: the address of the section itself. */
  | { readonly view: 'index' }
  /** `extension` is the place under the Extensions type, absent for its list; `code` is the code the Nodes page has chosen `scheme` the link scheme the Link schemes page has chosen and `ending` the ending Name resolution has chosen, each absent for the first. */
  | { readonly view: 'type', readonly type: IntegrationType, readonly extension?: ExtensionPlace, readonly code?: string, readonly scheme?: string, readonly ending?: string }
  | { readonly view: 'entry', readonly id: string }
  /** Every package, as cards. */
  | { readonly view: 'packages' }
  /** One package's Info page; `name` is written as a package name is (`isPackageName`). */
  | { readonly view: 'package', readonly name: string }
  | { readonly view: 'health' }
  | { readonly view: 'loading' }
  | { readonly view: 'unpacked' }

export interface Resolved {
  readonly place: Place
  /** The address this place should have, when the one asked for is not it. */
  readonly canonical: string | null
}

const MAX_ID_LENGTH = 1024

/** The type whose page chooses one of its codes, by the `code` of the address. */
const CODED_TYPE: IntegrationType = 'network-node'

/** The type whose page chooses one of its schemes, by the `scheme` of the address. */
const SCHEMED_TYPE: IntegrationType = 'link-scheme'

/** The type whose page chooses one of the endings it lists together, by the `ending` of the address. */
const ENDED_TYPE: IntegrationType = 'name-resolution'

/** The code `/models` chooses on the Nodes page. */
const MODELS_CODE = 'LLM_0_1'

/** A link scheme as the browser writes it, without its colon (RFC 3986). */
const SCHEME_NAME = /^[a-z][a-z0-9+.-]{0,63}$/u
/** An ending as a resolver declares it: a dot and one label. */
const ENDING = /^\.[a-z0-9-]{1,63}$/u

export function pathFor (place: Place): string {
  switch (place.view) {
    case 'index': return SECTION_PATH
    case 'type':
      if (place.extension !== undefined) return extensionPathFor(place.extension.view, place.extension.id ?? undefined)
      return place.code !== undefined ? `${SECTION_PATH}/type/${place.type}?code=${encodeURIComponent(place.code)}`
        : place.scheme !== undefined ? `${SECTION_PATH}/type/${place.type}?scheme=${encodeURIComponent(place.scheme)}`
          : place.ending !== undefined ? `${SECTION_PATH}/type/${place.type}?ending=${encodeURIComponent(place.ending)}`
            : `${SECTION_PATH}/type/${place.type}`
    case 'entry': return `${SECTION_PATH}/entry/${encodeURIComponent(place.id)}`
    case 'packages': return `${SECTION_PATH}/packages`
    case 'package': return `${SECTION_PATH}/package/${encodeURIComponent(place.name)}`
    case 'health': return `${SECTION_PATH}/health`
    case 'loading': return `${SECTION_PATH}/loading`
    case 'unpacked': return `${SECTION_PATH}/unpacked`
  }
}

/** What follows the section's name in `pathFor(place)`: what Settings keeps as the section's own part of the address. */
export function restFor (place: Place): string {
  return pathFor(place).slice(SECTION_PATH.length)
}

function idFrom (segment: string | undefined): string | null {
  if (segment === undefined || segment === '') return null
  try {
    const id = decodeURIComponent(segment)
    return id === '' || id.length > MAX_ID_LENGTH ? null : id
  } catch {
    return null
  }
}

function packageNameFrom (segment: string | undefined): string | null {
  if (segment === undefined || segment === '') return null
  try {
    const name = decodeURIComponent(segment)
    return isPackageName(name) ? name : null
  } catch {
    return null
  }
}

/** An address that names no place, or a type or an id that is none, is the index. `pathname` starts with the section's path. */
export function placeFor (pathname: string, search = ''): Resolved {
  const asked = `${pathname}${search}`
  const inside = pathname === SECTION_PATH || pathname.startsWith(`${SECTION_PATH}/`) ? pathname.slice(SECTION_PATH.length) : ''
  const [first, second, ...below] = inside.split('/').filter((part) => part !== '')
  let place: Place = { view: 'index' }
  if (first === 'type' && second === 'extension') {
    const extension = extensionPlaceFor(`/${below.join('/')}`, search)
    place = extension.view === 'list' ? { view: 'type', type: 'extension' } : { view: 'type', type: 'extension', extension }
  } else if (first === 'type' && second === CODED_TYPE) {
    const code = new URLSearchParams(search).get('code')
    place = code === null || code === '' || code.length > MAX_ID_LENGTH ? { view: 'type', type: CODED_TYPE } : { view: 'type', type: CODED_TYPE, code }
  } else if (first === 'type' && second === SCHEMED_TYPE) {
    const scheme = new URLSearchParams(search).get('scheme')
    place = scheme !== null && SCHEME_NAME.test(scheme) ? { view: 'type', type: SCHEMED_TYPE, scheme } : { view: 'type', type: SCHEMED_TYPE }
  } else if (first === 'type' && second === ENDED_TYPE) {
    const ending = new URLSearchParams(search).get('ending')
    place = ending !== null && ENDING.test(ending) ? { view: 'type', type: ENDED_TYPE, ending } : { view: 'type', type: ENDED_TYPE }
  } else if (first === 'type' && (INTEGRATION_TYPES as readonly string[]).includes(second ?? '')) place = { view: 'type', type: second as IntegrationType }
  else if (first === 'health') place = { view: 'health' }
  else if (first === 'loading') place = { view: 'loading' }
  else if (first === 'models') place = { view: 'type', type: CODED_TYPE, code: MODELS_CODE }
  else if (first === 'packages') place = { view: 'packages' }
  else if (first === 'package') {
    const name = packageNameFrom(second)
    if (name !== null) place = { view: 'package', name }
  }
  else if (first === 'unpacked') place = { view: 'unpacked' }
  else if (first === 'entry') {
    const id = idFrom(second)
    if (id !== null) place = { view: 'entry', id }
  }
  const canonical = pathFor(place)
  return { place, canonical: asked === canonical ? null : canonical }
}
