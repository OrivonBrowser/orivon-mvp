// The groups of the two Ethereum codes the record page asks for, in one place: the page's `use` calls ask for them (`set-record.ts`), and the packet's first start grants the page these and no others (`../main/index.ts`).
// The codes define more groups than a record change needs (the series and the plan of `ETH_0_1`, the read of `ETH_NET_0_1`, which the page reads through the read-only code), and an origin that holds a group serves every page of it.

/** The groups of `ETH_0_1` the page asks for: the person's addresses and the one signature of a change. The series, the plan and the batch of the code are never asked. */
export const KEYS_GROUPS: readonly string[] = ['addresses', 'sign']
/** The group of `ETH_NET_0_1` the page asks for: sending the signed change. Reading the chain is the other code's, asked without proof of its own. */
export const SEND_GROUPS: readonly string[] = ['broadcast']

/** What the first start grants the page, by code: exactly the groups it asks for. */
export const ENS_RECORDS_TAKES: Readonly<Record<string, readonly string[]>> = { ETH_0_1: KEYS_GROUPS, ETH_NET_0_1: SEND_GROUPS }
