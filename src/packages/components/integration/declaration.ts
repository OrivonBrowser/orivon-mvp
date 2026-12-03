// What the components package declares: the Web3 Score provider that comes with the browser. It declares itself as a site that offers a provider would, in
// a declaration the browser reads the way it reads any other; the only differences are that no site serves it and that the origin it is said to come from
// is one the browser reserves for its own files (`src/integrations/reserved-origin.ts`). It is data: there is no page, no host and no file to pin.
import type { Web3ScoreIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'

/** The origin the package's rows are served as: a name under the one the browser reserves for its own integrations. */
export const COMPONENTS_ORIGIN = `https://components.${RESERVED_HOST}`

/** The package as the shelf lists it; the rows it holds are core's table (`src/main/integrations/builtins/packages.ts`). */
export const COMPONENTS_PACKAGE = {
  name: 'orivon.components',
  title: 'Orivon Components',
  summary: 'What every Orivon is made of: how it loads a site, its start pages, proxy, agent and scores, and the codes sites ask for things with.',
  origin: COMPONENTS_ORIGIN
} as const

/** The registry row of the provider the browser ships. */
export const ATTILA_ROW_ID = 'builtin:attila'

/** Where the provider publishes its judgements. */
const ATTILA_ADDRESS = 'ipfs://attila.orivonstack.eth/score'

export const ATTILA_DECLARATION: Web3ScoreIntegration = {
  type: 'web3-score',
  id: 'attila',
  name: 'Attila',
  address: ATTILA_ADDRESS
}

/** Each Web3 Score provider the package ships: the registry row it is and the declaration that row reads. */
export const SCORE_PROVIDER_ROWS: readonly { readonly rowId: string, readonly declaration: Web3ScoreIntegration }[] = [
  { rowId: ATTILA_ROW_ID, declaration: ATTILA_DECLARATION }
]
