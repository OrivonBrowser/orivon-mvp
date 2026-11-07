// The resolver for `eth://` addresses. The address already names the file, so resolving one is parsing it: nothing is looked up, and the
// only form is the File pointer, `0x` and 40 hexadecimal digits.

import { parseEthUrl } from '../resolution/pointer-text.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import type { NameResolver } from '../resolution/providers.js'
import { MAX_ADDRESS_NAME } from '../address.js'

function canonical (name: string): string {
  const pointer = name.length > MAX_ADDRESS_NAME ? undefined : parseEthUrl(`eth://${name}`)
  if (pointer === undefined) throw new ResolutionError('invalid-name', `eth://${name.slice(0, 48)} is not an address this build loads: write eth:// and the file's pointer, 0x and 40 hexadecimal digits`)
  return pointer
}

export function createEthfsAddressResolvers (): NameResolver[] {
  return [{
    id: 'eth-address',
    namespaces: ['eth:'],
    canonicalName: canonical,
    async resolve (name): Promise<NameRecord[]> {
      const pointer = canonical(name)
      // One file, one origin: a pointer reached through a second spelling would be a second origin with its own grants.
      if (pointer !== name) throw new ResolutionError('invalid-name', `eth://${name} is not in canonical form (${pointer})`)
      return [{ type: 'contenthash', pointer: { kind: 'ethfs', pointer }, provenance: { via: 'address' } }]
    }
  }]
}
