// Which place an address names: `orivon://integrations/` the first type, `/type/<type>` a type's list, `/entry/<id>`
// one integration, `/health`, `/loading` and `/models`; under `/type/extension`, the details of an extension and its keyboard
// shortcuts. Pure.
import { INTEGRATION_TYPES } from '../../../contracts/integrations.js'
import type { IntegrationType } from '../../../contracts/integrations.js'
import { pathFor as extensionPathFor, placeFor as extensionPlaceFor } from './types/extensions/router.js'
import type { Place as ExtensionPlace } from './types/extensions/router.js'

export type Place =
  /** `type` null is the first type the sidebar lists. `extension` is the place under the Extensions type, absent for its list. */
  | { readonly view: 'type', readonly type: IntegrationType | null, readonly extension?: ExtensionPlace }
  | { readonly view: 'entry', readonly id: string }
  | { readonly view: 'health' }
  | { readonly view: 'loading' }
  | { readonly view: 'models' }

export interface Resolved {
  readonly place: Place
  /** The address this place should have, when the one asked for is not it. */
  readonly canonical: string | null
}

const MAX_ID_LENGTH = 1024

export function pathFor (place: Place): string {
  switch (place.view) {
    case 'type':
      if (place.extension !== undefined) return extensionPathFor(place.extension.view, place.extension.id ?? undefined)
      return place.type === null ? '/' : `/type/${place.type}`
    case 'entry': return `/entry/${encodeURIComponent(place.id)}`
    case 'health': return '/health'
    case 'loading': return '/loading'
    case 'models': return '/models'
  }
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

/** An address that names no place, or a type or an id that is none, is the first type's list. */
export function placeFor (pathname: string, search = ''): Resolved {
  const asked = `${pathname}${search}`
  const [first, second, ...below] = pathname.split('/').filter((part) => part !== '')
  let place: Place = { view: 'type', type: null }
  if (first === 'type' && second === 'extension') {
    const extension = extensionPlaceFor(`/${below.join('/')}`, search)
    place = extension.view === 'list' ? { view: 'type', type: 'extension' } : { view: 'type', type: 'extension', extension }
  } else if (first === 'type' && (INTEGRATION_TYPES as readonly string[]).includes(second ?? '')) place = { view: 'type', type: second as IntegrationType }
  else if (first === 'health') place = { view: 'health' }
  else if (first === 'loading') place = { view: 'loading' }
  else if (first === 'models') place = { view: 'models' }
  else if (first === 'entry') {
    const id = idFrom(second)
    if (id !== null) place = { view: 'entry', id }
  }
  const canonical = pathFor(place)
  return { place, canonical: asked === canonical ? null : canonical }
}
