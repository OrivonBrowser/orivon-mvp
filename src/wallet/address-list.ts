// The Address list: turns an Account and a Crypto into addresses by index. It holds no key. A derivation list is
// only a path template the browser fills in; a fixed list names addresses that need no key here and is for viewing only.

import type { StandardCode } from '../contracts/index.js'

interface ListBase {
  /** The id of the registry row that offers it; with `code` it names one row. */
  readonly id: string
  readonly code: StandardCode
  readonly label: string
}

/** Addresses derived at `pathTemplate`, which has exactly one `{i}` or `{i}'` (`key-list.ts`). */
export interface DerivationListInfo extends ListBase {
  readonly kind: 'derivation'
  readonly pathTemplate: string
  /** Read by the Crypto to pick the encoding when the code has several (`p2wpkh`, `p2tr`). */
  readonly format?: string
}

/** Addresses the person holds no key for, listed to be looked at; never handed to a site, never a default. */
export interface FixedListInfo extends ListBase {
  readonly kind: 'fixed'
}

/** The plain data of a list, which is all the triage reads. */
export type AddressListInfo = DerivationListInfo | FixedListInfo

/** What an install pins of a list's description: a list that later describes itself differently is no longer the one the person added. */
export const pinOfList = (list: AddressListInfo): string => JSON.stringify(list.kind === 'derivation' ? [list.kind, list.pathTemplate, list.format ?? null] : [list.kind])

/** The path template a pin (`pinOfList`) records, or undefined for a list that only shows addresses or a pin this build did not write. */
export function templateOfPin (pin: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(pin)
    return Array.isArray(parsed) && parsed[0] === 'derivation' && typeof parsed[1] === 'string' ? parsed[1] : undefined
  } catch {
    return undefined
  }
}

export interface AddressRange {
  readonly start: number
  readonly count: number
}

/** Most addresses one range asks for. */
export const MAX_RANGE = 100

export type AddressListProvider = DerivationListInfo | (FixedListInfo & { addresses: (range: AddressRange) => Promise<readonly string[]> })
