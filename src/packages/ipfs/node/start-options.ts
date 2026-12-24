// What a start of the node asks before the component can run, asked side by side: the steps do not depend on each other, except that the router's answer decides an option, so the port's choice is
// taken and the port settled before the options are read.

import type { StartTable } from './start-table.js'
import type { LocalNodeConfig } from '../../../protocols/local-node/protocol.js'

export interface StartQuestions {
  readonly base: Readonly<Record<string, string>>
  readonly secret: () => Promise<LocalNodeConfig['secret']>
  readonly clock: () => Promise<unknown>
  /** The person's earlier choice of opening a port, read before the port is settled. */
  readonly openChoice: () => Promise<unknown>
  readonly settlePort: () => Promise<unknown>
  readonly routing: () => Promise<Readonly<Record<string, string>>>
  /** The options the settled port asks for. */
  readonly portOptions: () => Readonly<Record<string, string>>
  readonly extraRoots: () => Promise<string>
}

export interface StartAnswers {
  readonly secret?: NonNullable<LocalNodeConfig['secret']>
  readonly options: Record<string, string>
  readonly extraRoots: string
}

export async function askStartQuestions (questions: StartQuestions, times: StartTable): Promise<StartAnswers> {
  const [secret, routed, extraRoots] = await Promise.all([
    times.time('secret', questions.secret),
    times.time('router', async () => {
      const [, , routed] = await Promise.all([questions.clock(), questions.openChoice().then(questions.settlePort), questions.routing()])
      return routed
    }),
    times.time('roots', questions.extraRoots)
  ])
  return { ...(secret === undefined ? {} : { secret }), options: { ...questions.base, ...routed, ...questions.portOptions() }, extraRoots }
}
