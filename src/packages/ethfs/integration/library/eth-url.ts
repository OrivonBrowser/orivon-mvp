// `eth://0x<pointer>`: the address of an EthFS file, named by the pointer of its File.

const SCHEME = 'eth://'
const POINTER = /^0x[0-9a-fA-F]{40}$/

export { parseEthUrl } from '../../../../protocols/resolution/pointer-text.js'

/** The one spelling of the address: `eth://` and the pointer in lower case. */
export function formatEthUrl (pointer: string): string {
  if (!POINTER.test(pointer)) throw new RangeError('a pointer is 0x and 40 hexadecimal digits')
  return `${SCHEME}${pointer.toLowerCase()}`
}
