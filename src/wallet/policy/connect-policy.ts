// When a site is connected to a wallet code without asking. One rule decides it: the first Web3 Score provider rates the
// site Level 4, no provider warns, the person has not switched the rule off, and the person has not taken this site's
// connection back. Pure: the facts are handed in and the answer is plain data.

import { parseStandardCode, satisfiesCode } from '../../broker/policy/standard-code.js'
import { COIN_CODES } from '../../standards/coins/index.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'

/** The codes a site connection is made of. Everything else a site asks for, a network or a store of files included, is asked. */
export const WALLET_CONNECT_CODES: ReadonlySet<string> = new Set(COIN_CODES)

/** The read-only network codes a connect may ask beside the wallet's own: reading the chain changes nothing and spends nothing, so it does not put the question to the person. */
const READ_ONLY_NETWORK: ReadonlyMap<string, string> = new Map([['ETH_NET_0_1_READONLY', 'read'], ['BTC_NET_0_1_READONLY', 'read']])

/** Whether `code` is one no site may hold (`browserOnly`): a site's ask for it is answered as for a code nothing defines, so a connect never carries it. */
const closedToSites = (code: string): boolean => OFFICIAL_MODULES.some((module) => module.browserOnly === true && satisfiesCode(module.code, code))

/**
 * The same list made from what the active Cryptos declare they use: the read-only form of a network code among their uses, asked by its `read` group.
 * A code that can do more than read (a full network code, whose `read` group a site asks by name) is not one, and neither is the read-only form of any
 * other kind of code or of a network closed to sites, which a Crypto may read for itself (a test network).
 */
export function readOnlyNetworksOf (uses: readonly { readonly code: string }[]): ReadonlyMap<string, string> {
  return new Map(uses.flatMap(({ code }) => {
    const parsed = parseStandardCode(code)
    return parsed?.profile === 'READONLY' && parsed.name.endsWith('_NET') && !closedToSites(code) ? [[code, 'read'] as const] : []
  }))
}

export const isWalletConnectCode = (code: string): boolean => WALLET_CONNECT_CODES.has(code)

export type ConnectDecision = 'silent' | 'prompt'

/** What the wallet remembers of a caller and a code. */
export interface ExistingConnection {
  /** The person switched the code off for this caller, and nothing has switched it on since. */
  readonly switchedOff: boolean
  /** What the person switched off could not be read, so `switchedOff` is no answer: the connection is asked, and what is given holds for this time only. */
  readonly unknown?: boolean
}

export interface ConnectFacts {
  /** The mix's unlock: the first provider in the person's order judged Level 4, no provider warns and none is still being asked. A score that is pending or unreachable is false. */
  readonly unlock: boolean
  /** The person's setting that lets a Level 4 site connect without a question. */
  readonly autoConnectOn: boolean
  /** The wallet's record of this caller and code, when it holds one. */
  readonly existing?: ExistingConnection | undefined
}

/** `silent` only when every fact allows it: a switch the person turned off stays off until they turn it on, whatever the site's score, and one that cannot be read counts as turned off. */
export function connectDecision (facts: ConnectFacts): ConnectDecision {
  if (!facts.unlock || !facts.autoConnectOn) return 'prompt'
  return facts.existing?.switchedOff === true || facts.existing?.unknown === true ? 'prompt' : 'silent'
}

/** A row of the question: a code and the group of it that is asked, if a module describes it. */
export interface AskedRow {
  readonly code: string
  readonly group: string | undefined
}

/**
 * Whether a question could be answered without being shown: it has a row of a wallet code, and each row is a group of a wallet code
 * or the read group of a read-only network code. A single row of any other code (a broadcast, a store of files, a code no module describes) puts the whole question to the person, because one
 * answer names every row it grants.
 */
export function onlyWalletRows (rows: readonly AskedRow[], readOnly: ReadonlyMap<string, string> = READ_ONLY_NETWORK): boolean {
  return rows.some((row) => isWalletConnectCode(row.code)) &&
    rows.every((row) => row.group !== undefined && (isWalletConnectCode(row.code) || readOnly.get(row.code) === row.group))
}
