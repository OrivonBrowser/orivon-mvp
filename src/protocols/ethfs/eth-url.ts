// `eth://0x<pointer>`: the address of an EthFS file, named by the pointer of its File.

const SCHEME = 'eth://'
const POINTER = /^0x[0-9a-fA-F]{40}$/

/** The pointer an `eth://` URL names, lower-case; `undefined` for anything else (another scheme, a path, a query, a fragment, a trailing slash, a filename). */
export function parseEthUrl (text: string): string | undefined {
  if (!text.startsWith(SCHEME)) return undefined
  const pointer = text.slice(SCHEME.length)
  return POINTER.test(pointer) ? pointer.toLowerCase() : undefined
}

/** The one spelling of the address: `eth://` and the pointer in lower case. */
export function formatEthUrl (pointer: string): string {
  if (!POINTER.test(pointer)) throw new RangeError('a pointer is 0x and 40 hexadecimal digits')
  return `${SCHEME}${pointer.toLowerCase()}`
}
