// The errors a dApp is thrown (EIP-1193, EIP-1474 and EIP-5792), and what a refusal of the browser's own call is among them.

/** The error a dApp is thrown (EIP-1193's `ProviderRpcError`): a number the libraries branch on, and words. */
export class ProviderRpcError extends Error {
  readonly code: number
  /** What a library decodes the failure from (an execution revert's return data, as hexadecimal); absent for every other error. */
  readonly data?: string
  constructor (code: number, message: string, data?: string) {
    super(message)
    this.name = 'ProviderRpcError'
    this.code = code
    if (data !== undefined) this.data = data
  }
}

export const userRejected = (): ProviderRpcError => new ProviderRpcError(4001, 'User rejected the request.')
export const unauthorized = (): ProviderRpcError => new ProviderRpcError(4100, 'The requested method and/or account has not been authorized by the user.')
export const unsupportedMethod = (): ProviderRpcError => new ProviderRpcError(4200, 'The Provider does not support the requested method.')
export const disconnected = (): ProviderRpcError => new ProviderRpcError(4900, 'The provider is disconnected.')
export const unrecognizedChain = (): ProviderRpcError => new ProviderRpcError(4902, 'Unrecognized chain ID. Try adding the chain using wallet_addEthereumChain first.')
export const methodNotFound = (): ProviderRpcError => new ProviderRpcError(-32601, 'The method does not exist or is not available.')
export const invalidParams = (words: string): ProviderRpcError => new ProviderRpcError(-32602, words)
export const internalError = (): ProviderRpcError => new ProviderRpcError(-32603, 'Internal error')
/** EIP-1474's "Transaction rejected": the network refused a transaction that was signed. `words` say what was wrong, and are a closed sentence the browser wrote, never a server's text. */
export const transactionRejected = (words?: string): ProviderRpcError => new ProviderRpcError(-32003, words === undefined ? 'Transaction rejected.' : `Transaction rejected: ${words}.`)
export const requestLimit = (): ProviderRpcError => new ProviderRpcError(-32005, 'Too many requests.')

// The errors EIP-5792 adds for a batch of calls. Their words never carry what the page wrote.
export const unsupportedCapability = (): ProviderRpcError => new ProviderRpcError(5700, 'The request needs a capability this browser does not have.')
/** A batch the browser could not build: most often a later call that fails until the earlier ones have run. A code of EIP-5792, so that a library can send the calls one at a time. */
export const batchNotPrepared = (): ProviderRpcError => new ProviderRpcError(5700, 'The browser could not prepare these calls together: one may only work after the calls before it have run. Send them one at a time.')
export const unsupportedChainId = (): ProviderRpcError => new ProviderRpcError(5710, 'The request is for a chain other than the one this browser is on.')
export const duplicateCallsId = (): ProviderRpcError => new ProviderRpcError(5720, 'A batch with this id was already sent.')
export const unknownCallsId = (): ProviderRpcError => new ProviderRpcError(5730, 'This batch id is not known.')
export const callsTooLarge = (): ProviderRpcError => new ProviderRpcError(5740, 'A batch holds at most eight calls.')
export const atomicityNotSupported = (): ProviderRpcError => new ProviderRpcError(5760, 'This browser sends the calls one after another and cannot send them atomically.')

/** What a refusal of the browser's own call is to a dApp. `denied` is the person's Reject, or a grant taken away under the call. */
export function errorOfOrivon (code: string): ProviderRpcError {
  switch (code) {
    case 'denied': case 'closed': case 'revoked': return userRejected()
    case 'invalid': return invalidParams('The request was refused: check its parameters.')
    case 'unavailable': return disconnected()
    case 'limit': return requestLimit()
    default: return internalError()
  }
}
