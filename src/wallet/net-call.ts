/** One call to ETH_NET_0_1_READONLY: the function name and its arguments, made for the party it is bound to. */
export type EthNetCall = (fn: string, args: readonly unknown[]) => Promise<unknown>
