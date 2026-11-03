// What the page of an installed Crypto answers when it speaks `CRYPTO_RULES_0_1`: here the build's own Crypto behind the wire (JSON text for
// plain data), so a test has an honest Crypto to run the proxy against, and `tweak` turns one answer into what a hostile one would give.
import type { CryptoOperation, CryptoProvider } from '../../../wallet/crypto.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import type { CryptoCall } from '../integration-crypto.js'

const TEXT = 1 << 18

export type Tweak = (fn: string, answer: Record<string, unknown> | string | null) => unknown

export function rulesHost (inner: CryptoProvider, tweak: Tweak = (_fn, answer) => answer): { call: CryptoCall, calls: Array<{ fn: string, args: readonly unknown[] }> } {
  const calls: Array<{ fn: string, args: readonly unknown[] }> = []
  const call: CryptoCall = async (fn, args) => {
    calls.push({ fn, args })
    if (fn === 'addressFromKey') return tweak(fn, await inner.addressFromKey(args[1] as Uint8Array, { path: args[2] as string, ...(typeof args[3] === 'string' ? { format: args[3] } : {}) }))
    const operation = decodePlain(args[1], TEXT) as unknown as CryptoOperation
    if (fn === 'prepare') {
      const from = args[2] as { path: string, scheme: string, address: string }
      const prepared = await inner.prepare(operation, { accountId: 'host', ...from })
      if (!prepared.ok) return tweak(fn, { ok: false, reason: prepared.reason })
      return tweak(fn, { ok: true, request: { ...prepared.request }, ...(prepared.carry === undefined ? {} : { carry: encodePlain(prepared.carry, TEXT) as string }) })
    }
    const carry = args[2] === null ? undefined : decodePlain(args[2], TEXT)
    const finished = await inner.finish(operation, carry, args[3] as Uint8Array)
    return tweak(fn, finished.ok ? { ok: true, result: encodePlain(finished.result, TEXT) as string } : { ok: false, reason: finished.reason })
  }
  return { call, calls }
}
