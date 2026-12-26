// The rules the router keeps for a function whose call or answer the shape language cannot judge: a coin type refused before any provider is asked, one provider
// that answers, an answer rewritten to its canonical text, and the namespace a keyed call routes by. One entry per `module.function`. Plain TypeScript; the router asks, nothing here asks a provider.
import { domainToASCII } from 'node:url'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { isPayableCoinType, recipientText } from '../../standards/pay-accounts.js'
import { withoutCcipRead } from '../integration-host/channel-ccip.js'
import type { NameLookupEnding } from '../diagnostics/name-lookup-hook.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../protocols/resolution/offchain-words.js'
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
  /** The function looks a name up (its records, the account it is paid to, the account that controls it): how each call ends is counted for the report. */
  readonly lookup?: true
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
  ['NAMES_0_1.resolve', { lookup: true }],
  ['NAMES_0_2.resolve', { lookup: true }],
  ['NAMES_0_3.resolve', { lookup: true }],
  ['NAMES_PAY_0_1.payTo', { gate: payableCoin, alone: true, check: accountOfCoin, lookup: true }],
  ['NAMES_OWNER_0_1.owner', { alone: true, lookup: true }],
  // A package names those of its functions whose answer says where money goes (`PacketListing.answeredAlone`): the first provider in the person's order answers or none does,
  // so one further down is never believed because one above it was quiet.
  ...PREINSTALLED_PACKETS.flatMap((packet) => packet.answeredAlone ?? []).map((key): [string, CallRules] => [key, { alone: true }])
])

const rulesOf = (moduleCode: string, fn: string): CallRules | undefined => RULES.get(`${moduleCode}.${fn}`)

/** Why `fn` of the module refuses these arguments before any provider is asked, or null. A refusal is counted for the report, by code and function. */
export function refusedArguments (moduleCode: string, fn: string, args: readonly unknown[]): string | null {
  const reason = rulesOf(moduleCode, fn)?.gate?.(args) ?? null
  if (reason !== null) noteRefusedCall(moduleCode, fn, 'argument-form')
  return reason
}

/** The last label of a name in lower case with a dot before it, or null when the name has none (empty, only dots) or the label cannot be one. */
export function namespaceOf (name: string): string | null {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name
  const label = domainToASCII(bare.slice(bare.lastIndexOf('.') + 1).toLowerCase())
  return /^[a-z0-9-]+$/.test(label) ? `.${label}` : null
}

export interface LookupCount {
  /** A provider is about to be asked; returns `at` for the line that notes when. */
  reached (at: number): number
  /** The call was answered. */
  answered (): void
  /** The walk ended without an answer, with the words the last provider gave. */
  ended (words: string | undefined): void
}

/**
 * How one call of a function that looks a name up ends, counted once for the report and only when a provider was asked: a call refused before that asked nobody, and a read
 * main makes for work no tab caused (an install's publisher) is no lookup a page, an agent or the person asked. Any other function counts nothing.
 */
export function startLookupCount (moduleCode: string, fn: string, background: boolean, note: ((ending: NameLookupEnding) => void) | undefined): LookupCount {
  const counting = rulesOf(moduleCode, fn)?.lookup === true && !background && note !== undefined
  let asked = false
  let counted = false
  const count = (ending: NameLookupEnding): void => {
    if (!counting || !asked || counted) return
    counted = true
    note?.(ending)
  }
  return {
    reached: (at) => { asked = true; return at },
    answered: () => { count('answered') },
    // An installed resolver's words are said under its name, so the sentence is looked for within them.
    ended: (words) => { count(words?.includes(OFFCHAIN_NOT_FOLLOWED) === true ? 'refusedOffchain' : 'failed') }
  }
}

/** Whether the first provider of the call's key answers `fn` alone. */
export const answersAlone = (moduleCode: string, fn: string): boolean => rulesOf(moduleCode, fn)?.alone === true

const MODULES_WITH_AN_ALONE_FUNCTION: ReadonlySet<string> = new Set([...RULES].filter(([, rules]) => rules.alone === true).map(([key]) => key.slice(0, key.indexOf('.'))))

/** Whether some function of the module is answered by one provider alone, so a row that cannot answer keeps its place in the order of the module's providers. */
export const hasAloneFunction = (moduleCode: string): boolean => MODULES_WITH_AN_ALONE_FUNCTION.has(moduleCode)

/** The arguments a provider is handed: for a call in a chain that follows no offchain lookup, those that tell a node to follow none (a chain's `call`), whichever node answers; any other call as it was made. */
export const handedArguments = (moduleCode: string, fn: string, args: readonly unknown[], followsNoOffchain: boolean): readonly unknown[] => followsNoOffchain ? withoutCcipRead(moduleCode, fn, args) : args

/** The answer to `fn` as the router passes it on, or undefined when it breaks a rule of its function. */
export function checkedAnswer (moduleCode: string, fn: string, args: readonly unknown[], value: unknown): { readonly value: unknown } | undefined {
  const check = rulesOf(moduleCode, fn)?.check
  return check === undefined ? { value } : check(args, value)
}
