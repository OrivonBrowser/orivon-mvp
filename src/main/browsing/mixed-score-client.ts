// Asks every Web3 Score provider the registry has on about a page and mixes what they answer (../../trust/score-mix.ts).
// Each provider has a client of its own, so the files one provider served are never taken for another's, and a provider
// that is turned off or removed takes its kept answers with it.
import { mixOperation } from '../../trust/operation-mix.js'
import type { CodeNote, CopyRead, OperationMix } from '../../trust/operation-mix.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { integrationKnownOf, integrationWarningsOf, mixedVerdict } from '../../trust/score-mix.js'
import type { IntegrationKnown, MixedVerdict, MixWarning, ScoreSource } from '../../trust/score-mix.js'
import type { ProviderVerdict } from '../../trust/score-provider.js'
import { ATTILA_ADDRESS, ATTILA_ID } from '../integrations/builtins/scores.js'
import { createScoreProviderClient } from './score-provider-client.js'
import type { ScoreProviderClient, ScoreProviderDeps } from './score-provider-client.js'

export interface MixedScoreDeps extends Omit<ScoreProviderDeps, 'providerAddress'> {
  /** The providers that are on, in the person's order, read at each lookup so a change applies at once. */
  readonly sources: () => readonly ScoreSource[]
  /** `web3.scoreMix`: off asks the first provider alone. */
  readonly mixOn: () => boolean
  /** Whether a provider's name is shown with who said it when it would pass for another's (`providerNameShown`); default true. The names an app reads are the provider's own, so a page lookup turns it off. */
  readonly qualifyNames?: boolean
}

export interface MixedScoreClient {
  /** What the providers say of a website identifier, mixed. Past `waitMs` a provider that has not answered is `pending` and its lookup carries on. Never throws. */
  readonly verdictFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /** What the providers say of the connection of an installed integration, by the identifier of the content it was pinned from (`connectionIdOf`), mixed as `verdictFor` mixes a website. Never throws. */
  readonly connectionFor: (id: string | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /** What the providers say of one integration, by what identifies it (`integrationIdOf`), mixed as `verdictFor` mixes a website: the first provider in the order that judged it is shown, every provider's warnings are kept and the lowest Security level. Never throws. */
  readonly integrationFor: (identity: IntegrationIdentity | undefined, waitMs?: number, origin?: string) => Promise<MixedVerdict>
  /**
   * What the providers say of the contract an operation calls, by its CAIP-10 account (`caip10For`), mixed by `mixOperation`: the lowest level any gave.
   * Past `waitMs` a provider that has not answered is `pending` and its lookup carries on. Never throws.
   * `copyOf` reads the `evmcode` identifier of the contract's code: it is called once, when the first lookup begins, and a provider that has no entry
   * for the address is asked for that identifier, within the same `waitMs`. An entry for the address always wins.
   */
  readonly operationFor: (id: string | undefined, waitMs?: number, origin?: string, copyOf?: () => Promise<CopyRead>) => Promise<OperationMix>
  /** The first provider in the order that has rated that connection, from what the providers last settled; asks no one. Undefined when none has, and after `forget`. */
  readonly connectionKnown: (id: string, origin?: string) => { readonly level: number, readonly by: string } | undefined
  /** The first provider in the order has yet to answer for the connection of `id`, so `connectionKnown` says nothing for now though a later answer may; false once it has, with none on, and after `forget`. Asks no one. */
  readonly connectionPending: (id: string, origin?: string) => boolean
  /** The first provider in the order that judged that integration, from what the providers last settled; asks no one. Undefined when none has, while the first provider in the order is still being asked for the first time (what it says may overturn a later one's word, so none is shown yet), and after `forget`. */
  readonly integrationKnown: (identity: IntegrationIdentity, origin?: string) => IntegrationKnown | undefined
  /** The first provider in the order is being asked about that integration for the first time and has not yet answered, so `integrationKnown` says nothing for now though a later answer may; false once it has, with none on, and after `forget`. Asks no one. */
  readonly integrationPending: (identity: IntegrationIdentity, origin?: string) => boolean
  /** The warnings of every provider that judged that integration, from what the providers last settled; asks no one. Unlike `integrationKnown` they are given while the first provider in the order is still being asked: a warning is a union, so what it says may add to them and never take one back. Empty when none warns, and after `forget`. */
  readonly integrationWarnings: (identity: IntegrationIdentity, origin?: string) => readonly MixWarning[]
  /** The first provider's own name; its address when its description cannot be read; undefined with none on. Never throws. */
  readonly providerName: (origin?: string) => Promise<string | undefined>
  /** Forgets the verdicts every provider's client kept for pages. */
  readonly forget: () => void
}

/**
 * Whether `source` is the provider Orivon ships, told by its row's id and the address it is read from together and never by
 * the name it gives itself: the official provider's name holds the browser's own, and a row's name is whatever its site chose.
 */
const isBrowsersOwn = (source: ScoreSource | undefined): boolean => source?.id === ATTILA_ID && source.address === ATTILA_ADDRESS

/**
 * `verdict` with the name its provider gave itself written as `providerNameShown` says, given the names of the other providers
 * that are on. `others` is undefined for the browser's own provider, which is shown by the name it gives.
 */
function shownAs (verdict: ProviderVerdict, others: readonly string[] | undefined, qualify: boolean): ProviderVerdict {
  return qualify && others !== undefined && 'provider' in verdict ? { ...verdict, provider: { ...verdict.provider, name: providerNameShown(verdict.provider.name, others) } } : verdict
}

/** What one provider said of an operation's contract, and whether the lookup by code figured in it. */
interface OperationAnswer {
  readonly verdict: ProviderVerdict
  /** The provider had no entry for the address, so the code was wanted. */
  readonly wanted: boolean
  /** The verdict is a judgment found by code. */
  readonly byCode: boolean
}

/** `promise`, or undefined when it has not settled after `ms`; with no `ms`, however long it takes. */
async function within<T> (promise: Promise<T>, ms: number | undefined): Promise<T | undefined> {
  if (ms === undefined) return await promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ms) })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Which words the log carries for the lookup by code: `by-code` when it found a judgment, else why the code a provider wanted was not read; none when no provider wanted it, or the read gave an identifier no provider has an entry for. */
function codeNote (answers: readonly OperationAnswer[], read: CopyRead | undefined): CodeNote | undefined {
  if (answers.some((answer) => answer.byCode)) return 'by-code'
  if (!answers.some((answer) => answer.wanted)) return undefined
  if (read === undefined) return 'timeout'
  return read.kind === 'none' ? read.why : undefined
}

export function createMixedScoreClient (deps: MixedScoreDeps): MixedScoreClient {
  const { sources, mixOn, qualifyNames = true, ...forClient } = deps
  const now = forClient.now ?? Date.now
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

  /**
   * The providers to ask, each with its client: every one in the person's order, or only the first when mixing is off. `others`
   * are, for each, the names of the browser's own provider when it is on (an installed row's name is its site's choice and qualifies no one), which a verdict's provider is shown against (`shown`), and none
   * for the browser's own provider, which is compared with no one; asked at each read, so a verdict kept from an earlier lookup
   * follows the registry.
   */
  function asked (mixing: boolean): { readonly clients: ScoreProviderClient[], readonly names: string[], readonly others: (string[] | undefined)[] } {
    const listed = sources()
    const everyClient = clientsFor(listed)
    const count = mixing ? everyClient.length : 1
    const kept = listed.slice(0, count)
    return { clients: everyClient.slice(0, count), names: kept.map((source) => source.name), others: kept.map((source, index) => isBrowsersOwn(source) ? undefined : listed.flatMap((other, at) => at === index || !isBrowsersOwn(other) ? [] : [other.name])) }
  }

  /**
   * One provider's word on an operation: its entry under the address, and only when it has none, its entry under the code `copy` reads.
   * The wait is shared: the read and the second lookup have what the first lookup left of it, and a read that is late leaves the provider still being asked.
   */
  async function askOperation (client: ScoreProviderClient, id: string | undefined, waitMs: number | undefined, origin: string | undefined, copy: Promise<CopyRead> | undefined): Promise<OperationAnswer> {
    const began = now()
    const byAddress = await client.operationVerdictFor(id, waitMs, origin)
    if (byAddress.status !== 'no-score' || copy === undefined) return { verdict: byAddress, wanted: false, byCode: false }
    const left = (): number | undefined => waitMs === undefined ? undefined : Math.max(0, waitMs - (now() - began))
    const made = await within(copy, left())
    if (made === undefined) return { verdict: { status: 'pending', address: byAddress.provider.address }, wanted: true, byCode: false }
    if (made.kind === 'none') return { verdict: byAddress, wanted: true, byCode: false }
    const byCode = await client.operationVerdictFor(made.id, left(), origin)
    if (byCode.status === 'judged' || byCode.status === 'pending' || byCode.status === 'unreachable') return { verdict: byCode, wanted: true, byCode: byCode.status === 'judged' }
    return { verdict: byAddress, wanted: true, byCode: false }
  }

  /** The verdicts of the providers `asked` gave, each written by the name its provider is shown by. */
  const shown = (verdicts: readonly (ProviderVerdict | undefined)[], others: readonly (readonly string[] | undefined)[]): ProviderVerdict[] =>
    verdicts.flatMap((verdict, index) => verdict === undefined ? [] : [shownAs(verdict, others[index], qualifyNames)])

  return {
    forget: () => { for (const client of clients.values()) client.forget() },
    async providerName (origin) {
      const listed = sources()
      const named = await clientsFor(listed)[0]?.providerName(origin)
      // The address stands in for a name that could not be read, and is the person's own text, not a name a provider gave.
      return named === undefined || named === listed[0]?.address || !qualifyNames || isBrowsersOwn(listed[0]) ? named : providerNameShown(named, listed.slice(1).filter(isBrowsersOwn).map((other) => other.name))
    },
    async verdictFor (id, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names, others } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.verdictFor(id, waitMs, origin)))
      return mixedVerdict(shown(verdicts, others), mixing, names)
    },
    async connectionFor (id, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names, others } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.connectionVerdictFor(id, waitMs, origin)))
      return mixedVerdict(shown(verdicts, others), mixing, names)
    },
    async integrationFor (identity, waitMs, origin) {
      const mixing = mixOn()
      const { clients: asking, names, others } = asked(mixing)
      const verdicts = await Promise.all(asking.map(async (client) => await client.integrationVerdictFor(identity, waitMs, origin)))
      return mixedVerdict(shown(verdicts, others), mixing, names)
    },
    async operationFor (id, waitMs, origin, copyOf) {
      const { clients: asking, names, others } = asked(mixOn())
      // Started with the lookups by address, never after them, and once for the call; only a provider with no entry for the address waits on it.
      const made: { read?: CopyRead } = {}
      const copy = copyOf === undefined || asking.length === 0
        ? undefined
        : copyOf().catch((): CopyRead => ({ kind: 'none', why: 'not-proven' })).then((read) => { made.read = read; return read })
      const answers = await Promise.all(asking.map(async (client) => await askOperation(client, id, waitMs, origin, copy)))
      const mix = mixOperation(shown(answers.map((answer) => answer.verdict), others), names)
      const code = codeNote(answers, made.read)
      return code === undefined ? mix : { ...mix, code }
    },
    connectionKnown (id, origin) {
      const { clients: asking, others } = asked(mixOn())
      for (const settled of shown(asking.map((client) => client.connectionSettled(id, origin)), others)) {
        if (settled.status === 'judged') return { level: settled.evaluation.trustlessity.level, by: settled.provider.name }
      }
      return undefined
    },
    connectionPending (id, origin) {
      return asked(mixOn()).clients[0]?.connectionPending(id, origin) === true
    },
    integrationKnown (identity, origin) {
      const { clients: asking, others } = asked(mixOn())
      return integrationKnownOf(shown(asking.map((client) => client.integrationSettled(identity, origin)), others), asking[0]?.integrationPending(identity, origin) === true)
    },
    integrationPending (identity, origin) {
      return asked(mixOn()).clients[0]?.integrationPending(identity, origin) === true
    },
    integrationWarnings (identity, origin) {
      const { clients: asking, others } = asked(mixOn())
      return integrationWarningsOf(shown(asking.map((client) => client.integrationSettled(identity, origin)), others))
    }
  }
}
