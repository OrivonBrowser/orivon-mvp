// The rules the router keeps for a function whose call or answer the shape language cannot judge: a coin type refused before any provider is asked, one provider
// that answers, an answer rewritten to its canonical text, and an answer that sets exactly one of its fields. One entry per `module.function`. Plain TypeScript; the router asks, nothing here asks a provider.
import { isPayableCoinType, recipientText } from '../../protocols/resolution/coin-types.js'
import { withoutCcipRead } from '../integration-host/channel-ccip.js'
import { noteRefusedCall } from './answer-form-notes.js'

/** Why these arguments are refused before any provider is asked, or null. */
type ArgumentGate = (args: readonly unknown[]) => string | null
/** The answer as the router passes it on, or undefined when it breaks a rule its function has. The shape was checked before this. */
type AnswerCheck = (args: readonly unknown[], value: unknown) => { readonly value: unknown } | undefined

interface CallRules {
  readonly gate?: ArgumentGate
  /** The first provider of the call's key answers alone: its failure ends the call, and no other provider is asked in its place. */
  readonly alone?: true
  readonly check?: AnswerCheck
}

const payableCoin: ArgumentGate = (args) => isPayableCoinType(args[1]) ? null : 'coinType is not a coin a name can be paid on'

/** The account written as its canonical text (an EVM account in EIP-55 case); an answer that is no account of the coin asked is refused. */
const accountOfCoin: AnswerCheck = (args, value) => {
  const answer = value as { readonly recipient: string | null }
  if (answer.recipient === null) return { value }
  const text = recipientText(args[1] as number, answer.recipient)
  return text === undefined ? undefined : { value: { ...answer, recipient: text } }
}

const RULES: ReadonlyMap<string, CallRules> = new Map([
  ['NAMES_PAY_0_1.payTo', { gate: payableCoin, alone: true, check: accountOfCoin }],
  ['NAMES_OWNER_0_1.owner', { alone: true }]
])

const rulesOf = (moduleCode: string, fn: string): CallRules | undefined => RULES.get(`${moduleCode}.${fn}`)

/** Why `fn` of the module refuses these arguments before any provider is asked, or null. A refusal is counted for the report, by code and function. */
export function refusedArguments (moduleCode: string, fn: string, args: readonly unknown[]): string | null {
  const reason = rulesOf(moduleCode, fn)?.gate?.(args) ?? null
  if (reason !== null) noteRefusedCall(moduleCode, fn, 'argument-form')
  return reason
}

/** Whether the first provider of the call's key answers `fn` alone. */
export const answersAlone = (moduleCode: string, fn: string): boolean => rulesOf(moduleCode, fn)?.alone === true

const MODULES_WITH_AN_ALONE_FUNCTION: ReadonlySet<string> = new Set([...RULES].filter(([, rules]) => rules.alone === true).map(([key]) => key.slice(0, key.indexOf('.'))))

/** Whether some function of the module is answered by one provider alone, so a row that cannot answer keeps its place in the order of the module's providers. */
export const hasAloneFunction = (moduleCode: string): boolean => MODULES_WITH_AN_ALONE_FUNCTION.has(moduleCode)

/** The arguments a provider is handed: for a call in a chain that follows no offchain lookup, those that tell a node to follow none (`ETH_NET_0_1.call`), whichever node answers; any other call as it was made. */
export const handedArguments = (moduleCode: string, fn: string, args: readonly unknown[], followsNoOffchain: boolean): readonly unknown[] => followsNoOffchain ? withoutCcipRead(moduleCode, fn, args) : args

/** Functions whose answer must set exactly one of these fields: the shape language cannot say it. */
const EXACTLY_ONE: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  ETH_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] }, SEPOLIA_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] }, HOODI_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] },
  GNOSIS_NET_0_1: { call: ['data', 'revert'] }
}

/** The answer to `fn` as the router passes it on, or undefined when it breaks a rule of its function. */
export function checkedAnswer (moduleCode: string, fn: string, args: readonly unknown[], value: unknown): { readonly value: unknown } | undefined {
  const fields = EXACTLY_ONE[moduleCode]?.[fn]
  const record = value as Record<string, unknown>
  if (fields !== undefined && fields.filter((field) => record[field] !== null && record[field] !== undefined).length !== 1) return undefined
  const check = rulesOf(moduleCode, fn)?.check
  return check === undefined ? { value } : check(args, value)
}
