// What the wallet knows about a name change the browser is making for a site, kept for the one transaction the change builds. The
// names caller asks the wallet to sign that transaction as it would any other, and the wallet finds here the name, the value the name
// held and the addresses published for the site, which only the browser's own read of the chain could say. An entry is found by the
// site, the contract and the calldata of the transaction, and the decoder checks the entry against those bytes before it shows any
// of it. Only main-process code holds an entry; a call that is not the names caller's finds none.
import { bytesToHex } from '@noble/hashes/utils.js'
import type { NameChangeContext } from '../../wallet/eth/decoders/ens-resolver.js'

export interface NameChangeBook {
  /** Keeps `change` for the signing of the call `data` to `to`, made for `site`, until the returned function is called. */
  hold: (site: string, to: string, data: Uint8Array, change: NameChangeContext) => () => void
  /** The change kept for the transaction a names call asks to sign (its `to` and `data` fields), or undefined when none is. */
  find: (site: string, transaction: unknown) => NameChangeContext | undefined
}

const HEX = /^0x(?:[0-9a-fA-F]{2})*$/

function dataOf (value: unknown): string | null {
  if (value instanceof Uint8Array) return bytesToHex(value)
  return typeof value === 'string' && HEX.test(value) ? value.slice(2).toLowerCase() : null
}

const keyOf = (site: string, to: string, data: string): string => `${site}\n${to.toLowerCase()}\n${data}`

export function createNameChangeBook (): NameChangeBook {
  const held = new Map<string, { readonly change: NameChangeContext, count: number }>()
  return {
    hold (site, to, data, change) {
      const key = keyOf(site, to, bytesToHex(data))
      const found = held.get(key)
      if (found === undefined) held.set(key, { change, count: 1 })
      else found.count += 1
      let released = false
      return () => {
        if (released) return
        released = true
        const entry = held.get(key)
        if (entry === undefined) return
        entry.count -= 1
        if (entry.count <= 0) held.delete(key)
      }
    },
    find (site, transaction) {
      const fields = typeof transaction === 'object' && transaction !== null ? transaction as { to?: unknown, data?: unknown } : {}
      const data = dataOf(fields.data)
      return typeof fields.to === 'string' && data !== null ? held.get(keyOf(site, fields.to, data))?.change : undefined
    }
  }
}
