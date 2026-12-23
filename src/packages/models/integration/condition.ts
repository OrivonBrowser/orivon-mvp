// What the person is told of connections that cannot answer: one standing report, since a few reports are all a host may hold and connections fail together.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { keysLeftWords } from '../gui-wire.js'
import type { ModelConnection } from './connection.js'
import { stateOf } from './view.js'
import type { ViewDeps } from './view.js'

const ID = 'connections'
const LEFT = 'keys-left'

export function reportCondition (deps: Pick<ViewDeps, 'engine' | 'keys' | 'health' | 'plan'> & { readonly connections: readonly ModelConnection[] }, condition: OrivonIntegrationHost['condition']): void {
  const wrong = deps.connections.filter((connection) => connection.on).map((connection) => stateOf(deps, connection)).filter((state) => state.state !== 'connected')
  const [first] = wrong
  if (first === undefined) condition(ID)
  else condition(ID, wrong.length === 1 ? `A model connection: ${first.words}` : `${String(wrong.length)} model connections cannot answer`, { standing: true })
}

export function reportLeftKeys (count: number, condition: OrivonIntegrationHost['condition']): void {
  if (count === 0) condition(LEFT)
  else condition(LEFT, keysLeftWords(count), { standing: true })
}
