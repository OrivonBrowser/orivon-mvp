// Asks every Web3 Score provider the registry has on about a page and mixes what they answer (../../trust/score-mix.ts).
// Each provider has a client of its own, so the files one provider served are never taken for another's, and a provider
// that is turned off or removed takes its kept answers with it.
import { mixOperation } from '../../trust/operation-mix.js'
import type { OperationMix } from '../../trust/operation-mix.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { integrationKnownOf, mixedVerdict } from '../../trust/score-mix.js'
import type { IntegrationKnown, MixedVerdict, ScoreSource } from '../../trust/score-mix.js'
import { createScoreProviderClient } from './score-provider-client.js'
import type { ScoreProviderClient, ScoreProviderDeps } from './score-provider-client.js'

export interface MixedScoreDeps extends Omit<ScoreProviderDeps, 'providerAddress'> {
  /** The providers that are on, in the person's order, read at each lookup so a change applies at once. */
  readonly sources: () => readonly ScoreSource[]
  /** `web3.scoreMix`: off asks the first provider alone. */
  readonly mixOn: () => boolean
}

export interface MixedScoreClient {
  /** What the providers say of a website identifier, mixed. Past `waitMs` a provider that has not answered is `pending` and its lookup carries on. Never throws. */
  readonly verdictFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /** What the providers say of the connection of an installed integration, by the identifier of the content it was pinned from (`connectionIdOf`), mixed as `verdictFor` mixes a website. Never throws. */
  readonly connectionFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /** What the providers say of one integration, by what identifies it (`integrationIdOf`), mixed as `verdictFor` mixes a website: the first provider in the order that judged it is shown, every provider's warnings are kept and the lowest Security level. Never throws. */
  readonly integrationFor: (identity: IntegrationIdentity | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /** What the providers say of the contract an operation calls, by its CAIP-10 account (`caip10For`), mixed by `mixOperation`: the lowest level any gave. Past `waitMs` a provider that has not answered is `pending` and its lookup carries on. Never throws. */
  readonly operationFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<OperationMix>
  /** The first provider in the order that has rated that connection, from what the providers last settled; asks no one. Undefined when none has, and after `forget`. */
  readonly connectionKnown: (id: string, origin?: string) => { readonly level: number, readonly by: string } | undefined
  /** The first provider in the order that judged that integration, from what the providers last settled; asks no one. Undefined when none has, while the first provider in the order is still being asked for the first time (what it says may overturn a later one's word, so none is shown yet), and after `forget`. */
  readonly integrationKnown: (identity: IntegrationIdentity, origin?: string) => IntegrationKnown | undefined
  /** The first provider's own name; its address when its description cannot be read; undefined with none on. Never throws. */
  readonly providerName: (origin?: string) => Promise<string | undefined>
  /** Forgets the verdicts every provider's client kept for pages. */
  readonly forget: () => void
}

export function createMixedScoreClient (deps: MixedScoreDeps): MixedScoreClient {
  const { sources, mixOn, ...forClient } = deps
  const clients = new Map<string, ScoreProviderClient>()

  /** The client of a provider; a provider no longer listed loses its client. */
  function clientsFor (listed: readonly ScoreSource[]): ScoreProviderClient[] {
    const keys = listed.map((source) => `${source.id}\n${source.address}`)
    for (const key of [...clients.keys()]) if (!keys.includes(key)) clients.delete(key)
    return listed.map((source, index) => {
      const key = keys[index]!
      let client = clients.get(key)
      if (client === undefined) {
        client = createScoreProviderClient({ ...forClient, providerAddress: () => source.address })
        clients.set(key, client)
      }
      return client
    })
  }

  /** The providers to ask, each with its client: every one in the person's order, or only the first when mixing is off. */
  function asked (mixing: boolean): { readonly clients: ScoreProviderClient[], readonly names: string[] } {
    const listed = sources()
    const everyClient = clientsFor(listed)
    const count = mixing ? everyClient.length : 1
    return { clients: everyClient.slice(0, count), names: listed.slice(0, count).map((source) => source.name) }
  }

  return {
    forget: () => { for (const client of clients.values()) client.forget() },
    async providerName (origin) {
      return await clientsFor(sources())[0]?.providerName(origin)
    },
    async verdictFor (id, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.verdictFor(id, waitMs, origin)))
      return mixedVerdict(verdicts, mixing, names)
    },
    async connectionFor (id, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.connectionVerdictFor(id, waitMs, origin)))
      return mixedVerdict(verdicts, mixing, names)
    },
    async integrationFor (identity, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.integrationVerdictFor(identity, waitMs, origin)))
      return mixedVerdict(verdicts, mixing, names)
    },
    async operationFor (id, waitMs, origin) {
      const { clients: asking, names } = asked(mixOn())
      const verdicts = await Promise.all(asking.map(async (client) => await client.operationVerdictFor(id, waitMs, origin)))
      return mixOperation(verdicts, names)
    },
    connectionKnown (id, origin) {
      for (const client of asked(mixOn()).clients) {
        const settled = client.connectionSettled(id, origin)
        if (settled?.status === 'judged') return { level: settled.evaluation.trustlessity.level, by: settled.provider.name }
      }
      return undefined
    },
    integrationKnown (identity, origin) {
      const { clients: asking } = asked(mixOn())
      return integrationKnownOf(asking.flatMap((client) => client.integrationSettled(identity, origin) ?? []), asking[0]?.integrationPending(identity, origin) === true)
    }
  }
}
