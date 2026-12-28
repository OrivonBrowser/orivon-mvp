// THORNode asked of several operators. A swap is deposited to the vault THORChain lists for a chain, and one server's word for that
// address is the one thing a dishonest server could use to redirect funds, so the vaults are read from every operator and a chain
// has a vault only when all of them name the same address and router. A chain they differ on, or an operator that does not list it,
// has none; fewer than two operators answering is no answer. A price is asked of every operator too, for it sets what is deposited. A quote
// that names a destination and a deposit's status come from the first operator that answers: they are checked elsewhere, against the vault
// and against the destination chain. A fee rate is the lower of the operators'
// figures, so one operator can only lower the floor a deposit must pay and never raise it.

import { ThornodeError, createThornodeClient } from './thornode.js'
import type { DepositStatus, InboundAddress, SwapQuote, SwapQuoteRequest, ThornodeCall, ThornodeClient, ThornodeFetch } from './thornode.js'
import type { ThornodeOperator } from './thornode-operators.js'

/** The operators that must name a vault for it to be paid. */
export const MIN_OPERATORS = 2

/** A vault with the operators that named it. `agreedBy` is empty, and the address and router are null, for a chain on which the operators differ. */
export interface AgreedVault extends InboundAddress {
  readonly agreedBy: readonly string[]
}

export interface OperatorAnswer {
  readonly operator: string
  readonly vaults: readonly InboundAddress[]
}

/** What each operator said of a chain they differ on. */
export interface Disagreement {
  readonly chain: string
  readonly named: readonly { readonly operator: string, readonly address: string | null, readonly router: string | null }[]
}

const sameAddress = (a: string | null, b: string | null): boolean => a === b || (a !== null && b !== null && a.startsWith('0x') && b.startsWith('0x') && a.toLowerCase() === b.toLowerCase())

const most = (values: readonly (bigint | null)[]): bigint | null => values.reduce<bigint | null>((best, value) => value !== null && (best === null || value > best) ? value : best, null)

/** The smallest figure, and none when any operator gives none: a rate an operator leaves out is no floor from that operator. */
const least = (values: readonly (bigint | null)[]): bigint | null => values.some((value) => value === null) ? null : values.reduce<bigint | null>((best, value) => best === null || (value !== null && value < best) ? value : best, null)

/**
 * The vaults every answer names, one entry per chain any answer lists. A pause any operator reports shows. The larger of the outbound fees and
 * dust figures stands, for those only make a swap unavailable, and the lower of the fee rates, for that figure is what a deposit pays.
 */
export function agreeOnVaults (answers: readonly OperatorAnswer[]): { readonly vaults: readonly AgreedVault[], readonly disagreements: readonly Disagreement[] } {
  const chains = [...new Set(answers.flatMap((answer) => answer.vaults.map((vault) => vault.chain)))]
  const disagreements: Disagreement[] = []
  const vaults = chains.map((chain): AgreedVault => {
    const named = answers.map((answer) => ({ operator: answer.operator, vault: answer.vaults.find((entry) => entry.chain === chain) }))
    const listed = named.flatMap((entry) => entry.vault === undefined ? [] : [entry.vault])
    const [first] = listed as [InboundAddress, ...InboundAddress[]]
    const agreed = listed.length === named.length && listed.every((vault) => sameAddress(vault.address, first.address) && sameAddress(vault.router, first.router))
    if (!agreed) disagreements.push({ chain, named: named.map(({ operator, vault }) => ({ operator, address: vault?.address ?? null, router: vault?.router ?? null })) })
    return {
      chain,
      address: agreed ? first.address : null,
      router: agreed ? first.router : null,
      halted: listed.some((vault) => vault.halted),
      globalTradingPaused: listed.some((vault) => vault.globalTradingPaused),
      chainTradingPaused: listed.some((vault) => vault.chainTradingPaused),
      chainLpActionsPaused: listed.some((vault) => vault.chainLpActionsPaused),
      gasRate: least(listed.map((vault) => vault.gasRate)),
      gasRateUnits: listed.find((vault) => vault.gasRateUnits !== null)?.gasRateUnits ?? null,
      outboundFee: most(listed.map((vault) => vault.outboundFee)),
      dustThreshold: most(listed.map((vault) => vault.dustThreshold)),
      agreedBy: agreed ? [...new Set(named.map((entry) => entry.operator))] : []
    }
  })
  return { vaults, disagreements }
}

/** How far two operators' prices of one swap may differ: their blocks and pools are a few seconds apart, never more than this. */
export const QUOTE_MARGIN_PERCENT = 3n

const apart = (a: bigint, b: bigint): boolean => (a > b ? a - b : b - a) * 100n > (a > b ? a : b) * QUOTE_MARGIN_PERCENT

export interface ThornodeQuorumOptions {
  readonly fetch: ThornodeFetch
  readonly operators: readonly ThornodeOperator[]
  readonly attemptMs?: number
  readonly now?: () => number
  /** Told, in words for a report, which operators did not answer and what each said of a vault they differ on. */
  readonly log?: (line: string) => void
}

export interface ThornodeQuorum {
  quote: (request: SwapQuoteRequest, call?: ThornodeCall) => Promise<SwapQuote>
  inboundAddresses: (call?: ThornodeCall) => Promise<readonly AgreedVault[]>
  depositStatus: (hash: string, call?: ThornodeCall) => Promise<DepositStatus | null>
}

const unavailable = (why: string): ThornodeError => new ThornodeError('unavailable', why)

const sayNamed = (entry: Disagreement['named'][number]): string => `${entry.operator} ${entry.address ?? 'lists none'}${entry.router === null ? '' : ` (router ${entry.router})`}`

export function createThornodeQuorum ({ fetch, operators, attemptMs, now, log = () => {} }: ThornodeQuorumOptions): ThornodeQuorum {
  // Operators are counted by name, so two names for one server would stand for two parties.
  const origins = operators.map(({ endpoint }) => new URL(endpoint).origin)
  if (new Set(origins).size !== origins.length) throw new Error('two THORNode operators are served from the same origin')
  const clients: readonly { readonly operator: string, readonly client: ThornodeClient }[] = operators.map(({ operator, endpoint }) => ({
    operator,
    client: createThornodeClient({ fetch, endpoint, ...(attemptMs === undefined ? {} : { attemptMs }), ...(now === undefined ? {} : { now }) })
  }))

  /** What the first operator that answered said, a `null` included: the next operator is asked only when an ask fails (no reply, a server error, a reply that is not an answer). A failure when none answered. */
  async function firstAnswer<T> (call: ThornodeCall | undefined, ask: (client: ThornodeClient) => Promise<T | null>): Promise<T | null> {
    for (const { operator, client } of clients) {
      try {
        return await ask(client)
      } catch (error) {
        if (!(error instanceof ThornodeError) || error.failure === 'invalid' || call?.signal?.aborted === true) throw error
        log(`[thornode] ${operator} did not answer: ${error.message}`)
      }
    }
    throw unavailable('no operator answered')
  }

  /** The price of a swap, which sets what the person deposits: every operator is asked, one that differs widely or stands alone ends the quote, and the one that pays out most is taken. */
  async function priced (request: SwapQuoteRequest, call: ThornodeCall | undefined): Promise<SwapQuote> {
    const settled = await Promise.allSettled(clients.map(async ({ client }) => await client.quote(request, call)))
    const quotes: SwapQuote[] = []
    for (const [at, result] of settled.entries()) {
      if (result.status === 'fulfilled') { if (result.value !== null) quotes.push(result.value); continue }
      const error: unknown = result.reason
      if (!(error instanceof ThornodeError) || error.failure === 'invalid' || call?.signal?.aborted === true) throw error
      log(`[thornode] ${clients[at]?.operator ?? '?'} did not answer: ${error.message}`)
    }
    const [best] = [...quotes].sort((a, b) => a.expectedAmountOut < b.expectedAmountOut ? 1 : a.expectedAmountOut > b.expectedAmountOut ? -1 : 0)
    if (best === undefined) throw unavailable('no operator has such a quote')
    // One server's word sets no price, as it names no vault: a swap it priced alone could not be deposited either.
    if (quotes.length < MIN_OPERATORS) throw unavailable('fewer than two operators priced this swap')
    if (quotes.some((quote) => apart(quote.expectedAmountOut, best.expectedAmountOut))) throw unavailable('the operators price this swap too far apart')
    return best
  }

  return {
    async quote (request, call) {
      // A quote that names a destination is asked of one operator: the price was set by a quote that named none, and only one operator need learn who is paid.
      if (request.destination === undefined) return await priced(request, call)
      const quote = await firstAnswer<SwapQuote>(call, async (client) => await client.quote(request, call))
      if (quote === null) throw unavailable('no operator has such a quote')
      return quote
    },
    async inboundAddresses (call) {
      const settled = await Promise.allSettled(clients.map(async ({ operator, client }) => ({ operator, vaults: await client.inboundAddresses(call) })))
      const answers: OperatorAnswer[] = []
      const silent: string[] = []
      for (const [at, result] of settled.entries()) {
        if (result.status === 'fulfilled') answers.push(result.value)
        else if (result.reason instanceof ThornodeError && call?.signal?.aborted !== true) silent.push(`${clients[at]?.operator ?? '?'} (${result.reason.message})`)
        else throw result.reason
      }
      if (silent.length > 0) log(`[thornode] the vaults were not read from ${silent.join(', ')}`)
      if (new Set(answers.map((answer) => answer.operator)).size < MIN_OPERATORS) throw unavailable('fewer than two operators answered')
      const { vaults, disagreements } = agreeOnVaults(answers)
      for (const disagreement of disagreements) log(`[thornode] the operators name different vaults for ${disagreement.chain}: ${disagreement.named.map(sayNamed).join('; ')}`)
      for (const answer of answers) for (const entry of answer.vaults) if (entry.gasRate === null) log(`[thornode] ${answer.operator} gave no fee rate for ${entry.chain}, so none is asked of a deposit there`)
      return vaults
    },
    async depositStatus (hash, call) {
      return await firstAnswer<DepositStatus>(call, async (client) => await client.depositStatus(hash, call))
    }
  }
}
