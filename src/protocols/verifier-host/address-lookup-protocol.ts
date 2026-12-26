// What the verifier host asks of main while the name relay runs, and main's answer: the addresses of a name, which the check of a CCIP-Read gateway judges
// before the host reads it, and whether a proxy applies to a server the host is about to dial. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

/** The host asks main for the addresses of `host` as the name relay finds them, to judge a CCIP-Read gateway before it reads it. Main answers with `address-answer`. */
export interface AddressLookupAsk { readonly type: 'address-lookup', readonly id: number, readonly host: string }

/**
 * What main found for `address-lookup` `id`: the addresses, `none` while no relay runs (the host looks the name up as it always did), or `refused` when the relay could not (the host fails the check, and looks nothing up).
 * It names the `host` it answers for, so an answer that reaches a host whose ask `id` was for another name is never taken as that ask's: a host makes its ids from 1 in each process.
 */
export type AddressAnswer =
  | { readonly type: 'address-answer', readonly id: number, readonly host: string, readonly kind: 'addresses', readonly addresses: readonly string[] }
  | { readonly type: 'address-answer', readonly id: number, readonly host: string, readonly kind: 'none' }
  | { readonly type: 'address-answer', readonly id: number, readonly host: string, readonly kind: 'refused' }

/** The most addresses one answer may carry: a name with more is refused, never cut, since the check judges every one. */
export const MAX_ANSWERED_ADDRESSES = 32

/** The host asks main whether no proxy applies to the server at `origin`, before it dials it at the address it checked. Main answers with `proxy-answer`. */
export interface ProxyLookupAsk { readonly type: 'proxy-lookup', readonly id: number, readonly origin: string }

/** Main's answer to `proxy-lookup` `id`, naming the `origin` it answers for, as `AddressAnswer` names its host. */
export interface ProxyAnswer { readonly type: 'proxy-answer', readonly id: number, readonly origin: string, readonly direct: boolean }
