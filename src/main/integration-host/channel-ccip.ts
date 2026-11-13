// What a host's channel allows an integration to ask of the chain's `call`. No Electron.
/**
 * What an integration may ask of `ETH_NET_0_1.call`: never to follow an off-chain lookup. Reading the chain is free for any
 * consumer only while the node reaches nothing but the chain, and a lookup is an address the contract chose.
 */
export function withoutCcipRead (module: string | undefined, fn: string, args: readonly unknown[]): readonly unknown[] {
  if (module !== 'ETH_NET_0_1' || fn !== 'call' || args.length === 0 || args.length > 3) return args
  const options = args[2]
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) return args
  return [args[0], args[1] ?? 'latest', { ...(options as object | undefined), ccipRead: false }]
}
