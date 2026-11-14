// Which place an address names: `orivon://wallet/` and `/accounts` the accounts, `/accounts/<id>` one account selected,
// `/import` the place to import a recovery phrase, `/send` the place to send from, `/addresses`, `/connections` and `/activity` the views of the addresses sites
// are given. An address that names none shows the accounts, so a link to a place a later view adds works before that view exists. A place only shows: nothing in the query or the hash is read, so an
// address can never fill a form in or start a flow. Pure.

export type Place =
  | { readonly view: 'accounts' }
  | { readonly view: 'account', readonly id: string }
  | { readonly view: 'import' }
  | { readonly view: 'send' }
  | { readonly view: 'addresses' }
  | { readonly view: 'connections' }
  | { readonly view: 'activity' }

export interface Resolved {
  readonly place: Place
  /** The address this place should have, when the one asked for is not it. */
  readonly canonical: string | null
}

const MAX_ID_LENGTH = 64

export function pathFor (place: Place): string {
  switch (place.view) {
    case 'accounts': return '/accounts'
    case 'account': return `/accounts/${encodeURIComponent(place.id)}`
    case 'import': return '/import'
    case 'send': return '/send'
    case 'addresses': return '/addresses'
    case 'connections': return '/connections'
    case 'activity': return '/activity'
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

export function placeFor (pathname: string, search = '', hash = ''): Resolved {
  const [first, second] = pathname.split('/').filter((part) => part !== '')
  let place: Place = { view: 'accounts' }
  if (first === 'import') place = { view: 'import' }
  else if (first === 'send' || first === 'addresses' || first === 'connections' || first === 'activity') place = { view: first }
  else if (first === 'accounts') {
    const id = idFrom(second)
    if (id !== null) place = { view: 'account', id }
  }
  const asked = `${pathname}${search}${hash}`
  const canonical = pathFor(place)
  // The address the wallet opens at is left as it is.
  const atRoot = place.view === 'accounts' && search === '' && hash === '' && (pathname === '/' || pathname === '')
  return { place, canonical: asked === canonical || atRoot ? null : canonical }
}
