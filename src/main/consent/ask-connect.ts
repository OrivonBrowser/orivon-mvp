// The question an integration's page puts to the person when it opens a connection to an address nothing it holds covers and its
// declaration says it may ask (`TcpCapability.askConnect`, contracts/manifest-net.ts). What may be asked, and what the pattern is, is
// ../../broker/policy/ask-connect.ts; the words and the panel are ./ask-connect-prompt.ts. This file is the order of things: read what the
// integration holds, ask once at a time, and on a yes add that one pattern to its `tcp.connect` grant, so the broker's own connect check
// lets it through and the integration's rows show and revoke it as they show every other pattern of that grant. No Electron.
//
// WHAT BOUNDS A PAGE THAT KEEPS ASKING: one question at a time for an integration, the same address shares one question, an address the
// person pressed No on is not asked again until the browser restarts, at most `MAX_QUESTIONS` questions for an integration in a run, and
// at most `MAX_ASKED_CONNECT_PATTERNS` addresses held that its declaration did not name.
import type { Broker } from '../../broker/broker-contracts.js'
import { MAX_ASKED_CONNECT_PATTERNS, addedConnectPatterns, askedConnectPattern, mayAskConnect } from '../../broker/policy/ask-connect.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Pattern } from '../../contracts/index.js'
import { withOriginTurn } from './request-grant.js'
import type { ConsentAnswer, PendingGrantPrompts } from './request-grant.js'

/** The most questions one integration may put in a run of the browser, answered or not (provisional: what settles it is how many addresses a person adds in practice). */
export const MAX_QUESTIONS = 8

/** What the asker needs of the broker: the registered manifest and the held grants of a principal, and the one write a yes makes. */
export type ConnectAskBroker = Pick<Broker, 'grant'> & { readonly app: Pick<Broker['app'], 'manifest' | 'grants'> }

/** Puts the question for `pattern` to the person, for the integration `principal`; resolves what they answered. Withdrawn when `abandoned` aborts. */
export type ConnectConsent = (principal: Principal, pattern: Pattern, abandoned?: AbortSignal) => Promise<ConsentAnswer>

/** What a principal's declaration lets it be asked about, and what it holds. */
interface Standing {
  readonly declared: readonly Pattern[]
  readonly held: readonly Pattern[]
}

export interface ConnectAskerDeps {
  readonly broker: ConnectAskBroker
  readonly consent: ConnectConsent
  /** One map for the whole run, so two hosts of one integration (a route's instance) share one queue. */
  readonly turns?: PendingGrantPrompts
  readonly log?: (message: string) => void
}

/**
 * Called when `principal`'s page asked to connect to `host:port`. Resolves true when a question ended with the address held (the person said yes, or a question that was ahead
 * of this one had), and false in every other case: nothing was to be asked, or the answer was no, or none. Never rejects. The connect is decided by the broker afterwards as
 * always, so neither answer is a promise about it.
 */
export interface ConnectAsker {
  (principal: Principal, host: string, port: number, abandoned?: AbortSignal): Promise<boolean>
  /**
   * The asker of one host of `principal`: what the declaration says of asking at all is read once, at the host's first connect, so the host's other connections
   * (an IPFS node opens hundreds) read no manifest; what the integration holds is read at each, as it moves with every yes. A manifest that could not be read is read again at the next.
   */
  readonly forHost: (principal: Principal) => (host: string, port: number, abandoned?: AbortSignal) => Promise<boolean>
}

export function createConnectAsker ({ broker, consent, turns = new Map(), log }: ConnectAskerDeps): ConnectAsker {
  const refused = new Map<Principal, Set<Pattern>>()
  const questions = new Map<Principal, number>()
  const pending = new Map<string, Promise<boolean>>()

  const heldFor = async (principal: Principal): Promise<readonly Pattern[] | undefined> =>
    (await broker.app.grants(principal)).find((grant) => grant.capability === 'tcp.connect')?.patterns

  /** What the principal's declaration lets it be asked about: the patterns it declares, or none when it may not be asked at all; undefined when its manifest could not be read. */
  async function declaredBy (principal: Principal): Promise<{ readonly patterns: readonly Pattern[] | undefined } | undefined> {
    // A principal the broker holds no manifest for (a site's own integration run on the fly, a host an install is testing) is not one that asks: not an error.
    const manifest = await broker.app.manifest(principal).catch(() => undefined)
    if (manifest === undefined) return undefined
    return { patterns: mayAskConnect(manifest) ? manifest.capabilities.net?.tcp?.connect ?? [] : undefined }
  }

  /** What the principal holds beside what its declaration lets it be asked about, when it may be asked at all. */
  async function holding (principal: Principal, declared: readonly Pattern[] | undefined): Promise<Standing | undefined> {
    if (declared === undefined) return undefined
    const held = await heldFor(principal)
    // No grant is no ask: a person who switched the kind off is not asked to switch one address back on.
    return held === undefined ? undefined : { declared, held }
  }

  /** The principal's manifest and what it holds, when it may be asked at all. */
  async function standing (principal: Principal): Promise<Standing | undefined> {
    return await holding(principal, (await declaredBy(principal))?.patterns)
  }

  async function answer (principal: Principal, host: string, port: number, pattern: Pattern, abandoned: AbortSignal | undefined): Promise<boolean> {
    // The turn came: another question may have added the address, or the person may have switched the kind off, meanwhile.
    const before = await standing(principal)
    if (before === undefined) return false
    if (before.held.includes(pattern)) return true
    if (askedConnectPattern(before.held, host, port) !== pattern) return false
    if ((questions.get(principal) ?? 0) >= MAX_QUESTIONS) return false
    questions.set(principal, (questions.get(principal) ?? 0) + 1)

    const said = await consent(principal, pattern, abandoned)
    if (said === 'denied') {
      refused.set(principal, (refused.get(principal) ?? new Set()).add(pattern))
      return false
    }
    if (said !== true) return false

    // The yes was given over what the person saw. Read again what the integration is and holds, as the grant that answers a page does after its question.
    const after = await standing(principal)
    if (after === undefined) return false
    if (after.held.includes(pattern)) return true
    if (askedConnectPattern(after.held, host, port) !== pattern) return false
    if (addedConnectPatterns(after.declared, after.held).length >= MAX_ASKED_CONNECT_PATTERNS) return false
    await broker.grant(principal, 'tcp.connect', [...after.held, pattern])
    return true
  }

  /** The order of things for one connect; `standingFirst` reads where the principal stands before any question. */
  async function ask (principal: Principal, host: string, port: number, abandoned: AbortSignal | undefined, standingFirst: () => Promise<Standing | undefined>): Promise<boolean> {
    try {
      const first = await standingFirst()
      if (first === undefined) return false
      const pattern = askedConnectPattern(first.held, host, port)
      if (pattern === null) return false
      if (refused.get(principal)?.has(pattern) === true) return false
      if (addedConnectPatterns(first.declared, first.held).length >= MAX_ASKED_CONNECT_PATTERNS) return false

      const key = `${principal}\u0000${pattern}`
      const inFlight = pending.get(key)
      if (inFlight !== undefined) return await inFlight
      const run = withOriginTurn(principal, turns, async () => await answer(principal, host, port, pattern, abandoned), abandoned)
        .catch((error: unknown) => {
          log?.(`[integration-host] a question about an address was not answered for ${principal}: ${String(error)}`)
          return false
        })
      pending.set(key, run)
      try {
        return await run
      } finally {
        pending.delete(key)
      }
    } catch (error) {
      log?.(`[integration-host] an address was not asked about for ${principal}: ${String(error)}`)
      return false
    }
  }

  const forHost = (principal: Principal): ReturnType<ConnectAsker['forHost']> => {
    let declaring: ReturnType<typeof declaredBy> | undefined
    /** What the declaration says, read once at the host's first connect; a manifest that could not be read is read again at the next. */
    const declared = async (): Promise<readonly Pattern[] | undefined> => {
      declaring ??= declaredBy(principal)
      const read = await declaring
      if (read === undefined) declaring = undefined
      return read?.patterns
    }
    return async (host, port, abandoned) => await ask(principal, host, port, abandoned, async () => await holding(principal, await declared()))
  }
  return Object.assign(async (principal: Principal, host: string, port: number, abandoned?: AbortSignal) => await ask(principal, host, port, abandoned, async () => await standing(principal)), { forHost })
}
