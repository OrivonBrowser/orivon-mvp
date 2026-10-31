// Which view of the Extensions type an address names, below `/type/extension` in the Integrations page: nothing is the list,
// `/details?id=` and `/shortcuts`. Pure.
export type ViewName = 'list' | 'details' | 'shortcuts'

export interface Place {
  readonly view: ViewName
  /** The extension a details view is about. */
  readonly id: string | null
}

/** Where the Extensions type sits in the Integrations page; a copy of `extensionsPath` in `src/main/pages/internal-pages.ts`, so a change to one is made in both. */
export const BASE = '/type/extension'

export function pathFor (view: ViewName, id?: string): string {
  switch (view) {
    case 'list': return BASE
    case 'shortcuts': return `${BASE}/shortcuts`
    case 'details': return `${BASE}/details?id=${encodeURIComponent(id ?? '')}`
  }
}

/** The place `rest` (the path below `BASE`) and `search` name. An unknown path, or a details view that names no extension, is the list. */
export function placeFor (rest: string, search: string): Place {
  const first = rest.split('/').filter((part) => part !== '')[0]
  if (first === 'shortcuts') return { view: 'shortcuts', id: null }
  if (first === 'details') {
    const id = new URLSearchParams(search).get('id')
    if (id !== null && id !== '') return { view: 'details', id }
  }
  return { view: 'list', id: null }
}
