// What a request of `window.ethereum` comes to, before anything runs: the plan `./eip1193.ts` makes and `./ethereum.ts` carries out.

/** How a read's answer is turned back into what a JSON-RPC node answers. */
export type ReadShape = 'quantity' | 'text' | 'bytes' | 'call' | 'block' | 'block-count' | 'uncle-count' | 'transaction' | 'receipt' | 'logs' | 'fee-history' | 'proof' | 'access-list'

/** The work a request asks for. A `value` plan is answered with no grant and no call. */
export type EthereumPlan =
  | { readonly kind: 'value', readonly value: unknown }
  /** `eth_chainId` and `net_version`: the chain the page is told and how it is written (hexadecimal, or decimal text). They need no grant; the handler notes what the page was told, so a later change of chain is measured against it. */
  | { readonly kind: 'chain', readonly chain: number, readonly value: string }
  /** `eth_accounts`: the addresses already given to this origin, or none. It never starts a connect, not even a silent one. */
  | { readonly kind: 'accounts' }
  /** `eth_requestAccounts` and `wallet_requestPermissions`: connect, then answer in the form asked. */
  | { readonly kind: 'connect', readonly answer: 'accounts' | 'permissions' }
  | { readonly kind: 'permissions' }
  | { readonly kind: 'revoke' }
  | { readonly kind: 'sign-message', readonly address: string, readonly message: Uint8Array }
  | { readonly kind: 'sign-typed', readonly address: string, readonly typedData: string }
  /** `transaction` is the argument of `ETH_0_1.signTransaction`; `from` is what the page named, to be held against the address this origin was given. */
  | { readonly kind: 'send', readonly transaction: Readonly<Record<string, unknown>>, readonly from: string | undefined }
  /** A read of the chain, made through `ETH_NET_0_1_READONLY` once the origin is connected: `fn` and `args` are the module's, `shape` says how its answer is turned back into JSON-RPC (`readResult`). */
  | { readonly kind: 'read', readonly fn: string, readonly args: readonly unknown[], readonly shape: ReadShape, readonly chainId?: number }
  /** `wallet_getCapabilities` (EIP-5792): what this browser does for each chain it serves, to be told once `address` is held against the address this origin was given. */
  | { readonly kind: 'capabilities', readonly address: string, readonly result: Readonly<Record<string, unknown>> }
  /** `wallet_sendCalls`: the batch as the argument of `ETH_0_1.sendSeries`; `id` is the one the site chose, and `from` is to be held as a send's is. */
  | { readonly kind: 'send-calls', readonly id: string | undefined, readonly from: string | undefined, readonly series: SeriesAsk }
  /** `wallet_getCallsStatus` and `wallet_showCallsStatus`: a batch by the id the page holds. */
  | { readonly kind: 'calls-status', readonly id: string }
  | { readonly kind: 'show-calls', readonly id: string }
  /** A transaction by its place in a block: the block is read, then the transaction its list names there. */
  | { readonly kind: 'transaction-at', readonly block: string, readonly index: number }
  /** `eth_coinbase`: the first address already given to this origin, or null. */
  | { readonly kind: 'coinbase' }
  /** `web3_sha3` and `personal_ecRecover`: worked out here, for a connected site. */
  | { readonly kind: 'hash', readonly data: Uint8Array }
  | { readonly kind: 'recover', readonly message: Uint8Array, readonly signature: `0x${string}` }
  /** `eth_sendRawTransaction`: a transaction signed elsewhere, sent under the grant a send asks for. */
  | { readonly kind: 'send-raw', readonly raw: Uint8Array }
  /** The filters of a JSON-RPC node, which the Crypto keeps for each site. `filter` is what one of logs asks for. */
  | { readonly kind: 'filter-new', readonly of: 'logs' | 'blocks' | 'pending', readonly filter?: Readonly<Record<string, unknown>> }
  | { readonly kind: 'filter-changes' | 'filter-logs' | 'filter-uninstall', readonly id: string }

/** The calls of a batch as the steps of a series: no gas, label or condition, since EIP-5792 has none. */
export interface SeriesAsk {
  readonly chainId: number
  readonly steps: readonly { readonly to: string, readonly data?: Uint8Array, readonly value?: string }[]
}
