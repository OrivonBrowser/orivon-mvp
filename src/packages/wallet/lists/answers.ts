// What the host of one Address list answers to `ADDRESS_LIST_0_1`: the one path template it derives at for its coin, and nothing for any other coin. The browser calls it for the wallet alone and
// fills in the index itself, so the list receives no key and no address, and it has no address of its own to show.
import type { WalletList } from '../integration/lists.js'

type Description = { readonly kind: 'derivation', readonly pathTemplate: string, readonly format?: string } | { readonly kind: 'fixed' }

/** The functions of `ADDRESS_LIST_0_1` for `list`, as the page hands them to the browser. */
export function answersOf (list: WalletList): Readonly<Record<string, (context: unknown, ...args: readonly unknown[]) => unknown>> {
  return {
    describe: (_context: unknown, coin: unknown): Description => coin === list.code
      ? { kind: 'derivation', pathTemplate: list.pathTemplate, ...(list.format === undefined ? {} : { format: list.format }) }
      : { kind: 'fixed' },
    addresses: (): readonly string[] => []
  }
}
