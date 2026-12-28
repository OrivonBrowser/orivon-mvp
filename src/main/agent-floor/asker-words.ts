// Who a question about a read names: the integration by the name its site gave it and that site. Pure; no Electron.

/** The longest name of an asker a question repeats. */
export const MAX_ASKER_NAME = 80

export interface Asker {
  readonly name: string
  readonly site?: string
}

/** The subject of the question's first sentence. `unnamed` stands in for an asker that gave no name. */
export function askerWords (asker: Asker, unnamed: string): string {
  const name = asker.name.trim() === '' ? unnamed : asker.name.trim().slice(0, MAX_ASKER_NAME)
  return `${name}${asker.site === undefined ? '' : ` from ${asker.site}`}`
}
