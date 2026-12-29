// What a call to Uniswap's Universal Router does, said from every command of it: the swap, the wrap and unwrap that surround it and each
// payout, with who gets it. It names the router "Uniswap" only at an address the table pins for the chain, because the calldata of any
// contract can claim to be a swap. Pure, noble only (the decoder the main process loads reaches this file), and bounded by the parser.
import { unlimitedFrom } from '../eth-calldata.js'
import { formatUnits, shortAddress, utcTime } from '../eth-facts.js'
import type { EthReading, FactRow } from '../eth-facts.js'
import { chainName, knownToken } from '../eth-known.js'
import { pinnedTokenBySymbol } from '../tokens.js'
import { CONTRACT_BALANCE, isUniswapRouter, uniswapDeployment } from '../uniswap-contracts.js'
import { isExecuteCall, isZeroAddress, parseExecute, ZERO_ADDRESS } from './universal-router-parse.js'
import type { Command, Party } from './universal-router-parse.js'

const UNKNOWN_TOKEN = 'This token is not one the browser knows, so the amount is in its smallest unit'
const UNREADABLE = 'The browser cannot tell what this request does. Sign it only if you know'
const MAX_NAMED = 3
const MAX_HEADLINE = 200

/** The whole part with thousands separated, so 1500 reads 1,500. */
function grouped (value: bigint, decimals: number): string {
  const [whole = '', fraction] = formatUnits(value, decimals).split('.')
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? digits : `${digits}.${fraction}`
}

const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

interface Reader {
  readonly chainId: bigint
  readonly router: string
  readonly weth: string | undefined
  readonly native: string
  readonly value: bigint
  readonly unknownTokens: Set<string>
  readonly outsiders: Set<string>
}

function nativeText (reader: Reader, wei: bigint): string {
  return `${grouped(wei, 18)} ${reader.native}`
}

function tokenText (reader: Reader, token: string, amount: bigint): string {
  if (isZeroAddress(token)) return amount === CONTRACT_BALANCE ? `all the ${reader.native} the router holds` : nativeText(reader, amount)
  const known = knownToken(reader.chainId, token)
  if (known === undefined) reader.unknownTokens.add(token)
  if (amount === CONTRACT_BALANCE) return `all the ${known?.symbol ?? shortAddress(token)} the router holds`
  if (known !== undefined) return `${grouped(amount, known.decimals)} ${known.symbol}`
  return `${amount.toString()} units of ${shortAddress(token)}`
}

function symbolOf (reader: Reader, token: string): string {
  if (isZeroAddress(token)) return reader.native
  const known = knownToken(reader.chainId, token)
  if (known === undefined) reader.unknownTokens.add(token)
  return known?.symbol ?? shortAddress(token)
}

function whoText (reader: Reader, who: Party): string {
  if (who === 'sender') return 'you'
  if (who === 'router') return 'the router'
  reader.outsiders.add(who)
  return shortAddress(who)
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

interface Draft {
  readonly swaps: string[]
  readonly others: string[]
  readonly warnings: string[]
  severe: boolean
}

/** A swap, with the coin it is paid in when the router wrapped the coin that came with the call. */
function swapClause (reader: Reader, commands: readonly Command[], index: number, draft: Draft): string {
  const step = commands[index]
  if (step?.kind !== 'swap') return ''
  const first = step.tokens[0] ?? ''
  const last = step.tokens.at(-1) ?? ''
  const fromCoin = !step.payerIsUser && reader.weth !== undefined && sameAddress(first, reader.weth) && commands.slice(0, index).some((earlier) => earlier.kind === 'wrap' && earlier.recipient === 'router')
  const changeBack = fromCoin && commands.slice(index + 1).some((later) => later.kind === 'unwrap' && later.recipient === 'sender' && !later.allowRevert)
  const give = fromCoin ? ZERO_ADDRESS : first
  let pay: string
  if (step.payerIsUser && (step.exact === 'in' ? step.amount === CONTRACT_BALANCE : step.limit >= CONTRACT_BALANCE)) {
    // The router reads the marker as its own balance, but takes that much from the person; a limit that size is no limit.
    pay = step.exact === 'in' ? `an amount of your ${symbolOf(reader, give)} the browser cannot know` : `as much of your ${symbolOf(reader, give)} as it takes`
    draft.severe = true
    draft.warnings.push('The amount taken from you is not fixed by this request')
  } else if (step.exact === 'out') {
    const cap = fromCoin && reader.value > 0n && reader.value < step.limit ? reader.value : step.limit
    pay = fromCoin && !changeBack && reader.value > 0n ? nativeText(reader, reader.value) : `up to ${tokenText(reader, give, cap)}`
  } else {
    pay = tokenText(reader, give, fromCoin && step.amount === CONTRACT_BALANCE ? reader.value : step.amount)
  }
  if (fromCoin && !changeBack && reader.value > 0n) draft.warnings.push('The part of the coin sent that the swap does not use is not returned to you')
  const get = step.exact === 'out' ? tokenText(reader, last, step.amount) : `at least ${tokenText(reader, last, step.limit)}`
  const where = step.recipient === 'sender' ? '' : step.recipient === 'router' ? ' (kept by the router)' : ` to ${whoText(reader, step.recipient)}`
  return `swap ${pay} for ${get}${where}${step.allowRevert ? ' (may be skipped)' : ''}`
}

function otherClause (reader: Reader, commands: readonly Command[], index: number, draft: Draft): string | null {
  const step = commands[index]
  if (step === undefined) return null
  const tail = step.allowRevert ? ' (may be skipped)' : ''
  switch (step.kind) {
    case 'wrap': {
      const used = step.recipient === 'router' && commands.slice(index + 1).some((later) => later.kind === 'swap' && !later.payerIsUser && reader.weth !== undefined && sameAddress(later.tokens[0] ?? '', reader.weth))
      return used ? null : `wrap ${tokenText(reader, ZERO_ADDRESS, step.amount)} for ${whoText(reader, step.recipient)}${tail}`
    }
    case 'unwrap': {
      const returnsChange = !step.allowRevert && step.recipient === 'sender' && commands.slice(0, index).some((earlier) => earlier.kind === 'swap' && !earlier.payerIsUser && reader.weth !== undefined && sameAddress(earlier.tokens[0] ?? '', reader.weth))
      if (returnsChange) return null
      return step.recipient === 'router' ? `unwrap the router's WETH${tail}` : `unwrap the router's WETH and send the coin to ${whoText(reader, step.recipient)}${tail}`
    }
    case 'sweep': return `send the router's ${symbolOf(reader, step.token)} to ${whoText(reader, step.recipient)}${tail}`
    case 'transfer': return `send ${tokenText(reader, step.token, step.amount)} from the router to ${whoText(reader, step.recipient)}${tail}`
    case 'portion': return `send ${(Number(step.bips) / 100).toString()}% of the router's ${symbolOf(reader, step.token)} to ${whoText(reader, step.recipient)}${tail}`
    case 'permit-transfer': return `take ${tokenText(reader, step.token, step.amount)} from you for ${whoText(reader, step.recipient)}${tail}`
    case 'permit': {
      const ours = sameAddress(step.spender, reader.router) || isUniswapRouter(reader.chainId, step.spender)
      const until = utcTime(step.expiration)
      if (step.amount >= unlimitedFrom(reader.chainId, step.token)) {
        draft.severe = true
        draft.warnings.push(`Unlimited allowance: ${shortAddress(step.spender)} could take every ${symbolOf(reader, step.token)} you hold`)
        return `let ${ours ? 'the router' : shortAddress(step.spender)} spend all your ${symbolOf(reader, step.token)}, with no limit${tail}`
      }
      if (!ours) {
        draft.severe = true
        draft.warnings.push(`This gives ${shortAddress(step.spender)}, which is not Uniswap's router, the right to spend your tokens`)
      }
      return `let ${ours ? 'the router' : shortAddress(step.spender)} spend up to ${tokenText(reader, step.token, step.amount)} of yours until ${until}${tail}`
    }
    case 'unknown':
      draft.severe = true
      draft.warnings.push('The request includes a step the browser cannot read')
      return `run a step the browser cannot read (${step.name})`
    case 'swap': return null
  }
}

/** What is still in the router after the last step. */
interface Left {
  /** Of the coin sent with the call, as the coin or wrapped: the most that stays. */
  readonly coin: bigint
  /** True when a swap took an amount of it that the request does not fix, so `coin` is a ceiling. */
  readonly ceiling: boolean
  /** Every other token a step left there, and whether it is what a swap bought. */
  readonly tokens: ReadonlyMap<string, boolean>
}

/**
 * Follows what is in the router through the steps, so that whatever no step takes out is said: the page's next call, or anybody's, can
 * sweep it. A step that can be skipped takes nothing out for certain, and what it would put there is counted as there. A token is taken out by a sweep, a transfer of the whole balance, a payout
 * of every share or (WETH) an unwrap, each only to a recipient outside the router, or by a swap the router pays with all of it; a fixed
 * amount takes only that much. What a swap bought is of no known amount, so only all of it takes it out.
 */
function leftInRouter (reader: Reader, commands: readonly Command[]): Left {
  const inside = (to: string): boolean => to === 'router' || isUniswapRouter(reader.chainId, to)
  const weth = (reader.weth ?? '').toLowerCase()
  const coin = { own: reader.value, wrapped: 0n, ceiling: false }
  const held = new Map<string, { readonly token: string, readonly amount: bigint | null, readonly bought: boolean }>()
  const add = (token: string, amount: bigint | null, bought: boolean): void => {
    const before = held.get(token.toLowerCase())
    const sum = before === undefined ? amount : before.amount === null || amount === null ? null : before.amount + amount
    held.set(token.toLowerCase(), { token, amount: sum, bought: bought || before?.bought === true })
  }
  const least = (a: bigint, b: bigint): bigint => a < b ? a : b
  /** Takes `amount` of `token` out of the router; the marker takes all of it. */
  const take = (token: string, amount: bigint): void => {
    const key = token.toLowerCase()
    const all = amount === CONTRACT_BALANCE
    // One amount leaves once: what the coin sent covers of it is not taken from the same token held beside it.
    let rest = amount
    if (isZeroAddress(token)) {
      const taken = all ? coin.own : least(rest, coin.own)
      coin.own -= taken
      rest -= taken
    }
    if (key === weth) {
      const taken = all ? coin.wrapped : least(rest, coin.wrapped)
      coin.wrapped -= taken
      rest -= taken
      if (coin.wrapped === 0n) coin.ceiling = false
    }
    const other = held.get(key)
    if (other === undefined) return
    if (all || (other.amount !== null && other.amount <= rest)) held.delete(key)
    else if (other.amount !== null) held.set(key, { ...other, amount: other.amount - rest })
  }
  /** What a step that may not run would leave in the router, beside what is there if it does not run. */
  const mayAdd = (step: Command): void => {
    if (step.kind === 'swap' && inside(step.recipient)) add(step.tokens.at(-1) ?? '', null, true)
    else if (step.kind === 'permit-transfer' && inside(step.recipient)) add(step.token, step.amount, false)
    else if (step.kind === 'wrap' && inside(step.recipient) && reader.weth !== undefined && coin.own > 0n) add(reader.weth, least(step.amount, coin.own), false)
    else if (step.kind === 'unwrap' && inside(step.recipient)) {
      const bought = held.get(weth)
      if (coin.wrapped > 0n || bought !== undefined) add(ZERO_ADDRESS, bought === undefined ? coin.wrapped : bought.amount === null ? null : coin.wrapped + bought.amount, bought?.bought === true)
    }
  }
  for (const step of commands) {
    if (step.allowRevert) {
      mayAdd(step)
      continue
    }
    switch (step.kind) {
      case 'wrap': {
        const moved = least(step.amount, coin.own)
        coin.own -= moved
        if (inside(step.recipient)) coin.wrapped += moved
        break
      }
      case 'unwrap': {
        const bought = held.get(weth)
        if (inside(step.recipient)) {
          coin.own += coin.wrapped
          if (bought !== undefined) add(ZERO_ADDRESS, bought.amount, bought.bought)
        }
        take(weth, CONTRACT_BALANCE)
        break
      }
      case 'swap': {
        const [first = '', last = ''] = [step.tokens[0], step.tokens.at(-1)]
        if (!step.payerIsUser) {
          if (step.exact === 'in') take(first, step.amount)
          else if (first.toLowerCase() === weth) coin.ceiling = coin.wrapped > 0n
        }
        if (inside(step.recipient)) add(last, null, true)
        break
      }
      case 'permit-transfer':
        if (inside(step.recipient)) add(step.token, step.amount, false)
        break
      case 'sweep':
        if (!inside(step.recipient)) take(step.token, CONTRACT_BALANCE)
        break
      case 'portion':
        if (step.bips === 10_000n && !inside(step.recipient)) take(step.token, CONTRACT_BALANCE)
        break
      case 'transfer':
        if (!inside(step.recipient)) take(step.token, step.amount)
        break
      case 'permit':
      case 'unknown':
        break
    }
  }
  return { coin: coin.own + coin.wrapped, ceiling: coin.ceiling, tokens: new Map([...held.values()].map((each) => [each.token, each.bought])) }
}

function describeCommands (reader: Reader, commands: readonly Command[], deadline: bigint | null, routerShown: string): EthReading {
  const draft: Draft = { swaps: [], others: [], warnings: [], severe: false }
  for (const [index, step] of commands.entries()) {
    const clause = step.kind === 'swap' ? swapClause(reader, commands, index, draft) : otherClause(reader, commands, index, draft)
    if (clause !== null && clause !== '') (step.kind === 'swap' ? draft.swaps : draft.others).push(clause)
  }
  const parts = [...draft.swaps, ...draft.others]
  let headline = draft.swaps.length > 0
    ? `${capital(parts[0] ?? '')} on Uniswap${parts.slice(1).map((part) => `, then ${part}`).join('')}`
    : parts.length === 0 ? "Call Uniswap's router with no steps" : `On Uniswap, ${parts.join(', then ')}`
  if (headline.length > MAX_HEADLINE) {
    headline = `Run ${commands.length.toString()} steps on Uniswap`
    draft.severe = true
  }
  if (commands.length === 0) draft.severe = true
  const sent = reader.value > 0n
  const left = leftInRouter(reader, commands)
  if (left.coin > 0n) {
    draft.severe = true
    draft.warnings.push(`${left.ceiling ? 'Up to ' : ''}${nativeText(reader, left.coin)} stays in the router, where anyone can take it`)
  }
  for (const [token, bought] of left.tokens) {
    draft.severe = true
    draft.warnings.push(`${bought ? 'The result' : symbolOf(reader, token)} stays in the router, where anyone can take it`)
  }
  if (commands.some((step) => step.allowRevert)) draft.warnings.push('A step can fail without stopping the rest of the request')
  if (reader.outsiders.size > 0) {
    const named = [...reader.outsiders].slice(0, MAX_NAMED).map(shortAddress).join(', ')
    draft.warnings.unshift(`Pays out to ${named}${reader.outsiders.size > MAX_NAMED ? ' and more' : ''}: make sure ${reader.outsiders.size === 1 ? 'it is' : 'they are'} yours or meant`)
  }
  if (reader.unknownTokens.size > 0) draft.warnings.push(UNKNOWN_TOKEN)
  const rows: FactRow[] = [{ label: 'Network', value: chainName(reader.chainId) }, { label: 'To', value: routerShown }]
  if (sent) rows.push({ label: 'Sends', value: nativeText(reader, reader.value) })
  for (const address of reader.outsiders) rows.push({ label: 'Pays out to', value: address })
  for (const address of reader.unknownTokens) rows.push({ label: 'Unknown token', value: address })
  if (deadline !== null) rows.push({ label: 'Deadline', value: utcTime(deadline) })
  rows.push({ label: 'Steps', value: commands.length === 0 ? 'none' : commands.map((step) => `${step.name}${step.allowRevert ? ' (may fail)' : ''}`).join(', ') })
  return {
    kind: draft.swaps.length > 0 ? 'swap' : 'contract-call', headline, rows, warnings: [...new Set(draft.warnings)], contract: routerShown,
    ...(draft.severe ? { severe: true as const } : {})
  }
}

/**
 * The reading of `data` sent with `value` to `contract`, when it is an `execute` call to a Universal Router the table pins for `chainId`;
 * null for any other call, which stays an unknown contract call. A call to the pinned router that cannot be read in full is said so and
 * rated at the top, never read in part.
 */
export function readUniversalRouterCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint): EthReading | null {
  const deployment = uniswapDeployment(chainId)
  if (deployment === undefined || !isExecuteCall(data) || !isUniswapRouter(chainId, contract)) return null
  const parsed = parseExecute(data)
  if (parsed === null) {
    return {
      kind: 'contract-call', headline: "Call Uniswap's router in a way the browser cannot read", severe: true, contract,
      rows: [
        { label: 'Network', value: chainName(chainId) }, { label: 'To', value: contract },
        ...(value > 0n ? [{ label: 'Sends', value: `${grouped(value, 18)} ${deployment.nativeSymbol}` }] : []),
        { label: 'Data', value: `${data.length.toString()} bytes` }
      ],
      warnings: [UNREADABLE]
    }
  }
  const reader: Reader = {
    chainId, router: contract, weth: pinnedTokenBySymbol(Number(chainId), 'WETH')?.contract, native: deployment.nativeSymbol, value, unknownTokens: new Set(), outsiders: new Set()
  }
  return describeCommands(reader, parsed.commands, parsed.deadline, contract)
}
