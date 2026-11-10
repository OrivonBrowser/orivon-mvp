// Helios's answers in the form the JSON-RPC writes them. Its WebAssembly gives an account's balance as a decimal string and a transaction count as a JavaScript
// number, where every amount and count of the RPC is `0x` and hexadecimal, which is what `ETH_NET_0_1` and `GNOSIS_NET_0_1` promise a page. Both chains' clients
// go through `inRpcForm`, so a page reading both is never told which one answered.

const DECIMAL = /^[0-9]+$/

/** The methods whose answer Helios writes in another form than the RPC's. Every other answer it gives (blocks, receipts, logs, fees, proofs) is already hexadecimal. */
const QUANTITIES: ReadonlySet<string> = new Set(['eth_getBalance', 'eth_getTransactionCount'])

function quantityOf (value: unknown): unknown {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return `0x${value.toString(16)}`
  if (typeof value === 'bigint' && value >= 0n) return `0x${value.toString(16)}`
  if (typeof value === 'string' && DECIMAL.test(value)) return `0x${BigInt(value).toString(16)}`
  return value
}

/** `answer` to `method`, written as the JSON-RPC writes it. A value already in that form, and every method not named above, is returned as it came. */
export function inRpcForm (method: string, answer: unknown): unknown {
  return QUANTITIES.has(method) ? quantityOf(answer) : answer
}
