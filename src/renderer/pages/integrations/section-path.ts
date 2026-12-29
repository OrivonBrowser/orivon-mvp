// Where the Integrations UI sits in Settings: its section is `/integrations`, so every address it draws or reads
// starts with this path (`orivon://settings/integrations/type/network-node`).
export const SECTION_PATH = '/integrations'

/** The part of an address after the section's name, with its query and hash: what Settings keeps for a section with a body. Null for an address outside the section. */
export function restOfAddress (address: string): string | null {
  const url = new URL(address, 'orivon://settings')
  if (url.pathname !== SECTION_PATH && !url.pathname.startsWith(`${SECTION_PATH}/`)) return null
  return `${url.pathname.slice(SECTION_PATH.length)}${url.search}${url.hash}`
}

/** The address `rest` names: path, query and hash, as the page's links write them. */
export function addressOfRest (rest: string): string {
  return `${SECTION_PATH}${rest === '' || '/?#'.includes(rest.charAt(0)) ? rest : `/${rest}`}`
}
