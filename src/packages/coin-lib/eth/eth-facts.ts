// The plain facts a person reads before an Ethereum signature, and how they are written as the one line a built-in
// decoder returns. Every piece of text that came from the payload goes through `visible` or `quoted`: a request can
// carry line breaks, right-to-left overrides and lines that read like the browser's own, and none of that may reach the
// screen as anything but visible characters.
import { clipDrawn, spellHidden, spellQuoted } from '../../../standards/decoders/hidden-characters.js'
import { MAX_MESSAGE_BYTES } from '../sign-payloads/eth.js'

export interface FactRow {
  readonly label: string
  readonly value: string
}

/** What the confirmation shows: a headline, the rows under it, and the things to be careful about. */
export interface Facts {
  readonly headline: string
  readonly rows: readonly FactRow[]
  readonly warnings: readonly string[]
}

export type EthKind =
  | 'transfer' | 'token-transfer' | 'approval' | 'approval-for-all' | 'revoke' | 'permit'
  | 'swap' | 'contract-call' | 'contract-creation' | 'message' | 'message-bytes' | 'sign-in' | 'typed-data'

/** The facts and what a screening step needs to rate them, read from the payload and from nothing else. */
export interface EthReading extends Facts {
  readonly kind: EthKind
  /** The address that gains power over the person's assets: a spender, an operator. */
  readonly spender?: string
  /** The token or the verifying contract the request is about. */
  readonly contract?: string
  /** True when an approval has no practical limit. */
  readonly unlimited?: true
  /** True when the request does something the browser cannot name in full or hands out power it did not mean to: rated at the top whatever its kind. */
  readonly severe?: true
  /** True when a sign-in's statement or a message is longer than a person reads at a glance (`LONG_TEXT` drawn characters): rated High, with a chip that names its length. */
  readonly longText?: true
  /** Set on a call to a contract none of Orivon's own readers claimed, with the data it carries and the coin it sends: the one kind of reading a Web3 Score provider's explanation of a function may be applied to. */
  readonly unclaimed?: { readonly data: Uint8Array, readonly value: bigint }
  /** The domain a sign-in message names, as the message writes it. */
  readonly signInDomain?: string
  /** The longest line this reading may be written in when it needs more than `MAX_FACTS_LINE`: the reading of a call to a declared name-system contract (`MAX_NAME_CALL_LINE`). */
  readonly maxLine?: number
  readonly chainId?: number
}

/** The longest line a built-in decoder may return, unless it is registered for more. */
export const MAX_FACTS_LINE = 500
/**
 * The longest line the reading of a declared name-system call may be written in. That reading holds the name, the record, the value it holds now and the
 * value the call writes (each a content address of some seventy characters, or more when it is not verified), the warnings, the network, the contract
 * and the fee: a long one runs past `MAX_FACTS_LINE`, and a line cut at that bound drops the value the call writes or the fee. A test holds the longest such call under it.
 */
export const MAX_NAME_CALL_LINE = 1000
/**
 * The most a message can draw for one part. A message holds at most `MAX_MESSAGE_BYTES` bytes, and a byte is drawn as five characters at
 * the most: a sign-in may hold a tab or a carriage return, which `visible` spells `\u{9}` and `\u{d}`, and every other control byte makes the
 * message unreadable; a character of two bytes or more is spelled in fewer than five per byte (a soft hyphen takes six for two bytes). So no part
 * of a message a wallet accepts reaches this: a sign-in is shown whole, and a part past it (only a caller that skipped the message cap can send
 * one) is cut with the cut shown and the request rated at the top.
 */
export const MAX_DRAWN = MAX_MESSAGE_BYTES * 5
/**
 * The longest line the Ethereum decoder may return for a sign-in: every part drawn whole (at most `MAX_DRAWN` together, since the message cap
 * bounds them together) and room for the labels, quotes and separators of at most eighty rows. A test holds the worst message under it.
 */
export const MAX_SIGN_IN_LINE = MAX_DRAWN + 10_000

const SEPARATOR = ' | '

/** A statement or message longer than this many drawn characters is more than a person reads at a glance: the sheet says how long it is and the request is rated High. */
export const LONG_TEXT = 500

/** How many characters the sheet draws of `text`: a run of white space is one space, and a stack of marks past three is three. */
export const drawnLength = (text: string): number => [...text.replace(/(\p{M}{3})\p{M}+/gu, '$1').replace(/\s+/gu, ' ').trim()].length

/** `text` with every character that draws as nothing or as a blank spelled out as \u{...}, so it shows as what it is. */
export const visible = spellHidden

/**
 * The start of `text` as visible characters, stopping before the visible output would pass `max` characters: a control
 * character takes the several characters of its \u{...} spelling, so the cut counts what is shown, not what was sent.
 * With `escape`, a backslash and a double quote are written with a backslash first.
 */
export function clip (text: string, max: number, escape = false): { text: string, cut: boolean } {
  const { text: start, cut } = clipDrawn(text, max, escape ? spellQuoted : spellHidden)
  return { text: cut ? `${start}...` : start, cut }
}

/** At most `max` visible characters of `text`, with an ellipsis where it was cut. */
export function shortened (text: string, max: number): string {
  return clip(text, max).text
}

/** `text` in double quotes, shortened, with quotes and backslashes escaped. */
export function quoted (text: string, max: number): string {
  return `"${clip(text, max, true).text}"`
}

/** An amount of `decimals` places as the digits a person reads: no trailing zeros, no exponent. */
export function formatUnits (value: bigint, decimals: number): string {
  const digits = value.toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return fraction === '' ? whole : `${whole}.${fraction}`
}

/**
 * A ceiling of `decimals` places for a person to read: rounded up, never down, to `digits` significant digits, and never below the whole part, so a
 * fee of 0.000068959649266112 reads 0.000069 and 12345.68 reads 12346. A ceiling written below what it caps would promise less than the request can
 * charge, and a value that is not zero never reads as nothing.
 */
export function formatCeiling (value: bigint, decimals: number, digits: number): string {
  const dropped = BigInt(Math.min(decimals, Math.max(0, value.toString().length - digits)))
  const step = 10n ** dropped
  return formatUnits((value + step - 1n) / step * step, decimals)
}

/** An address short enough for a headline. The rows carry the whole address. */
export function shortAddress (address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

/** The last second a date can be written for. */
export const LAST_DATE = 8_640_000_000_000n

/** How long a Permit2 allowance lasts: an expiry of 0 is the block the request is mined in. */
export const allowedUntil = (expiration: bigint): string => expiration === 0n ? 'this block only' : expiration > LAST_DATE ? 'no end date' : utcTime(expiration)
export const noEndDate = (spender: string): string => `${shortAddress(spender)} keeps this allowance with no end date`

/** A time in seconds since 1970 as UTC text, or the number itself when it is out of range. */
export function utcTime (seconds: bigint): string {
  if (seconds > LAST_DATE) return seconds.toString()
  return `${new Date(Number(seconds) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/**
 * The facts as one line: the headline, the warnings, then the rows, joined by " | ". Rows are dropped from the end until
 * the line fits `max`, and the headline is cut last, so a warning is never the part that falls off.
 */
export function factsLine (facts: Facts, max = MAX_FACTS_LINE): string {
  const part = (text: string): string => text.replaceAll('|', '\\|')
  const lead = [facts.headline, ...facts.warnings.map((warning) => `Warning: ${warning}`)].map(part)
  const rows = facts.rows.map((row) => part(`${row.label}: ${row.value}`))
  const withNote = (): string[] => rows.length < facts.rows.length ? [...lead, part(`Warning: ${(facts.rows.length - rows.length).toString()} more facts are not shown`)] : lead
  while (rows.length > 0 && [...withNote(), ...rows].join(SEPARATOR).length > max) rows.pop()
  const line = [...withNote(), ...rows].join(SEPARATOR)
  if (line.length <= max) return line
  const cut = line.slice(0, max - 3)
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}...`
}
