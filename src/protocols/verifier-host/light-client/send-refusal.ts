// Why an execution server refused a signed transaction, as one word of a fixed list. The words a server uses differ by client
// (geth, erigon, nethermind, reth and besu each have their own), and a server's text may quote an address, so a refusal is read
// here for what it says and only the word is kept: it goes in the log and in the failure the wallet is told.

/** The reasons a server refuses a transaction. `other` is every refusal this list does not name. */
export const SEND_REFUSAL_REASONS = [
  'underpriced', 'fee-below-base', 'insufficient-funds', 'intrinsic-gas', 'gas-limit', 'invalid-sender', 'chain-id',
  'nonce-gap', 'nonce-used', 'tx-type', 'rate-limited', 'other'
] as const

export type SendRefusalReason = typeof SEND_REFUSAL_REASONS[number]

/** The first pattern that matches decides, so a message that names two things is read as the more specific: the base fee before the minimum fee, the intrinsic gas before the gas limit. */
const BY_MESSAGE: ReadonlyArray<readonly [SendRefusalReason, RegExp]> = [
  // A fee cap under the block's base fee: geth `max fee per gas less than block base fee`, besu `Gas price below current base fee` and `Max fee per gas below current base fee`, nethermind `FeeTooLow, MaxFeePerGas too low`.
  ['fee-below-base', /(?:fee|gas) ?(?:cap|price)?[^.]{0,40}(?:less than|below|lower than)[^.]{0,20}base ?fee|base ?fee too low|max ?fee ?per ?gas too low|max ?fee ?per ?gas[^.]{0,30}(?:below|less than)/i],
  // A fee under what the server's pool takes: geth `transaction underpriced`, `replacement transaction underpriced` and `transaction gas price below minimum: gas tip cap`, erigon `underpriced` and `fee too low`,
  // nethermind `FeeTooLow` and `FeeTooLowToCompete`, reth `insufficient gas price to replace existing transaction`, besu `Gas price below configured minimum gas price`.
  ['underpriced', /underpriced|fee ?too ?low|gas price (?:is )?(?:too low|below)|gas tip cap|tip (?:cap )?(?:is )?(?:too low|below)|priority fee[^.]{0,30}(?:too low|below)|insufficient gas price|could not replace existing tx|replaced by transaction with higher tip|replacement ?not ?allowed/i],
  // The intrinsic gas is the gas a transaction costs before it runs: geth `intrinsic gas too low`, erigon `IntrinsicGas`, besu `Intrinsic gas exceeds gas limit`, geth's `insufficient gas for floor data gas cost`.
  ['intrinsic-gas', /intrinsic ?gas|floor data gas|call gas cost exceeds/i],
  ['gas-limit', /exceeds (?:the )?(?:block|maximum|max|per-transaction)[^.]{0,30}gas limit|gas limit (?:reached|too high|exceeded|exceeds|above|is above)|gas ?limit ?exceeded|block gas limit|gas uint64 overflow|gas limit.{0,20}cap/i],
  // The balance does not cover the value and the most gas can cost: geth and erigon `insufficient funds for gas * price + value`, besu `Upfront cost exceeds account balance`, revm `lack of funds`, reth `transaction overdraws from account`, nethermind `InsufficientFunds`.
  ['insufficient-funds', /insufficient ?(?:funds|balance)|lack of funds|upfront cost exceeds|overdraw|not enough funds|exceeds (?:the )?(?:account )?balance/i],
  ['invalid-sender', /invalid ?sender|sender ?(?:is ?)?(?:not an eoa|a contract|contract)|sender account not authorized|invalid transaction v, r, s|invalid (?:transaction )?signature|invalidsignature|could not recover sender/i],
  ['chain-id', /chain ?id|replay-protected|wrong chain|eip-?155(?!\d)/i],
  ['nonce-gap', /nonce too high|nonce ?gap|nonce is too high|future transaction/i],
  ['nonce-used', /nonce too low|nonce is too low|old ?nonce|nonce has already been used/i],
  ['tx-type', /(?:transaction|tx) type (?:is )?not (?:supported|activated|allowed)|unsupported (?:transaction|tx) type|nottxsupported|type not supported|fork supporting this transaction type|(?:blob|set.?code|access ?list|dynamic.?fee) transactions? (?:are |is )?(?:not|disabled)/i],
  // A server's pool or quota, not the transaction's own fault: `txpool is full`, `account limit exceeded`, `rate limit`, `too many requests`, a quota of the plan.
  ['rate-limited', /rate.?limit|too many requests|request limit|limit exceeded|exceeded[^.]{0,30}(?:limit|quota|capacity)|quota|throttl|(?:tx)?pool is full|sub-pool is full|pool limit|discarded on insert|over capacity/i]
]

/**
 * What a JSON-RPC code says alone, for the codes whose meaning does not depend on a server's words: EIP-1474's `limit exceeded`, and the codes geth gave to a transaction's own refusals
 * (`-38010` to `-38026`) that a few providers answer a send with too. A code is read only when the words say nothing.
 */
const BY_CODE: Readonly<Record<number, SendRefusalReason>> = {
  [-32005]: 'rate-limited',
  [-38010]: 'nonce-used',
  [-38011]: 'nonce-gap',
  [-38013]: 'intrinsic-gas',
  [-38014]: 'insufficient-funds',
  [-38015]: 'gas-limit',
  [-38024]: 'invalid-sender',
  [-38026]: 'rate-limited'
}

/** The reason a server gave for refusing a transaction, from its JSON-RPC error, as one word. The message is read and never kept. */
export function classifySendRefusal (code: number | undefined, message: string): SendRefusalReason {
  const found = BY_MESSAGE.find(([, pattern]) => pattern.test(message))
  if (found !== undefined) return found[0]
  return code !== undefined && Object.hasOwn(BY_CODE, code) ? BY_CODE[code] as SendRefusalReason : 'other'
}

/**
 * Whether the refusal is the server's own policy, so that another server may take the same bytes: its pool takes no transaction at that price, or it takes no more of them. Every other
 * reason is the transaction's: no server will take it, and sending it again could only repeat it.
 */
export const isServerPolicy = (reason: SendRefusalReason): boolean => reason === 'underpriced' || reason === 'rate-limited'

/** The marker `SendFailure`'s message puts before the reason, which `sendRefusalOf` reads back. */
const REFUSED_WITH = 'refused the transaction: '

/** The words of a refusal: the reason, and the code when the server gave one. */
export function sendRefusalWords (reason: SendRefusalReason, code: number | undefined): string {
  return `the server ${REFUSED_WITH}${reason}${code === undefined ? '' : ` (code ${String(code)})`}`
}

const REASON_IN_WORDS = new RegExp(`${REFUSED_WITH}([a-z-]+)`)

/** The reason a failed send's words name, or undefined when they name none: the words of a failure that is no refusal, a message of another source. */
export function sendRefusalOf (words: string): SendRefusalReason | undefined {
  const named = REASON_IN_WORDS.exec(words)?.[1]
  return SEND_REFUSAL_REASONS.find((reason) => reason === named)
}
