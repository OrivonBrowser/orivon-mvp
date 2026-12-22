// Who a question about a read names: the integration by the name its site gave it and that site, and the agent that comes with the browser by its own name
// and the fact that it comes with Orivon. The reserved origin it is served from is never put to the person. Pure; no Electron.
import { AGENT_NAME } from '../../packages/agent/integration/declaration.js'
import { COMES_WITH } from '../builtin-agent/shown-origin.js'

/** The longest name of an asker a question repeats. */
export const MAX_ASKER_NAME = 80

export interface Asker {
  readonly name: string
  readonly site?: string
  /** Set from the registry's own row for the agent that comes with the browser, never from anything a call says of itself. */
  readonly builtIn?: true
}

/** The subject of the question's first sentence. `unnamed` stands in for an asker that gave no name. */
export function askerWords (asker: Asker, unnamed: string): string {
  if (asker.builtIn === true) return `${AGENT_NAME}, which ${COMES_WITH},`
  const name = asker.name.trim() === '' ? unnamed : asker.name.trim().slice(0, MAX_ASKER_NAME)
  return `${name}${asker.site === undefined ? '' : ` from ${asker.site}`}`
}
