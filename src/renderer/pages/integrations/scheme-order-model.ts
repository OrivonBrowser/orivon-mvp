// What the order of the schemes that share an identity says and where a move lands, apart from the page that draws it.

/** One scheme of a group: the id and key (the scheme) of its row, which a move names, and the name the row is listed by. */
export interface SchemeOrderClaim {
  readonly id: string
  readonly key: string
  readonly name: string
}

/** The schemes served now that declare one identity, as main lists them, in the person's order. */
export interface SchemeOrderGroup {
  readonly identity: string
  /** What the kind of content is called (the record type's own name). */
  readonly name: string
  readonly claims: readonly SchemeOrderClaim[]
}

export const SCHEME_ORDER_TITLE = 'Schemes that serve the same content'

/** Under the title, once: what the order is for. */
export const SCHEME_ORDER_WORDS = 'When two schemes open the same kind of content, the first one in the list is the one taken at its word for that content, such as where the content of a mark is read from. Drag a scheme, or press Alt+Up / Alt+Down on its grip, to change which comes first.'

/** What a group of schemes is called: the kind of content its addresses name, by the name the record type has. */
export const groupWords = (group: Pick<SchemeOrderGroup, 'name'>): string => `${group.name} content`

/** What a scheme's line says of its place: the first is taken at its word, and the others are not while it is above them. */
export const placeWords = (index: number): string => index === 0 ? 'Taken at its word' : 'Not taken at its word while one above is'

/** The id a row of the list carries: its row and its scheme, which tell it apart from any other row. */
export const claimKey = (claim: Pick<SchemeOrderClaim, 'id' | 'key'>): string => `${claim.id}\n${claim.key}`

/** Where a row dropped at `index` of the list as it stands (counted with the dragged row still in it) lands once it is lifted out: the registry counts a move among the other rows. */
export function dropPlace (claims: readonly SchemeOrderClaim[], key: string, index: number): number {
  const from = claims.findIndex((claim) => claimKey(claim) === key)
  return from !== -1 && index > from ? index - 1 : index
}

/** The place a row nudged by `delta` lands, or null at the end of the list or for a row that is not in it. */
export function nudgePlace (claims: readonly SchemeOrderClaim[], key: string, delta: -1 | 1): number | null {
  const from = claims.findIndex((claim) => claimKey(claim) === key)
  if (from === -1) return null
  const to = from + delta
  return to < 0 || to >= claims.length ? null : to
}
