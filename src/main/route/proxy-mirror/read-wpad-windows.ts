// What Windows keeps of the places a proxy script is found automatically, as `reg query` prints it: the address DHCP gave (option 252, in the
// `DhcpInterfaceOptions` value of each interface) and the DNS domain the computer is in. Only the values it needs are read. Pure.

import { KEY_LINE, VALUE_LINE } from './read-windows.js'

/** A record of the value is five little-endian words (the option, one unknown, the length, the vendor-specific flag, one unknown), then the data padded to a word. */
const HEADER_BYTES = 20
const SCRIPT_OPTION = 252
/** The values a client keeps are a few hundred bytes; one larger than this is not read. */
const MOST_BLOB_BYTES = 65_536
/** What a URL holds: printable ASCII with no space. */
const URL_TEXT = /^[!-~]+$/
/** A character no text value of a registry holds in a domain; one could end it or start another. */
const CONTROL = /[\u0000-\u001f\u007f]/

/**
 * The address option 252 holds in `blob`, the way Chromium reads the string a DHCP server gave: up to the first zero byte of the data,
 * white space trimmed (a server may count its terminating zero or end with a newline). The first record that has data and is not
 * vendor-specific counts. Undefined where there is none, where the value is cut short before it, or where the text is no URL's.
 */
export function dhcpOptionText (blob: Buffer): string | undefined {
  let at = 0
  while (at + HEADER_BYTES <= blob.length) {
    const length = blob.readUInt32LE(at + 8)
    const room = blob.length - at - HEADER_BYTES
    if (length > room) return undefined
    if (blob.readUInt32LE(at) === SCRIPT_OPTION && blob.readUInt32LE(at + 12) === 0 && length > 0) {
      const data = blob.subarray(at + HEADER_BYTES, at + HEADER_BYTES + length)
      const end = data.indexOf(0)
      const text = data.subarray(0, end === -1 ? data.length : end).toString('latin1').trim()
      if (URL_TEXT.test(text)) return text
    }
    at += HEADER_BYTES + Math.min(Math.ceil(length / 4) * 4, room)
  }
  return undefined
}

/** One value `reg query` printed, with the key it sits under. */
interface Printed {
  readonly key: string
  readonly name: string
  readonly type: string
  readonly data: string
}

function printedValues (output: string | undefined): Printed[] {
  const values: Printed[] = []
  let key: string | undefined
  for (const raw of (output ?? '').split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (KEY_LINE.test(line)) {
      key = line
      continue
    }
    const found = VALUE_LINE.exec(line)
    if (found !== null && key !== undefined) values.push({ key, name: found[1] as string, type: found[2] as string, data: found[3] ?? '' })
  }
  return values
}

/** The keys of the interfaces that are up: those whose `DhcpIPAddress`, as `reg query ... /s` printed it, is an address the computer holds now. */
export function interfacesUp (leases: string | undefined, held: readonly string[]): ReadonlySet<string> {
  return new Set(printedValues(leases).filter((value) => value.name.toLowerCase() === 'dhcpipaddress' && held.includes(value.data.trim())).map((value) => value.key))
}

/**
 * The addresses option 252 holds in the `DhcpInterfaceOptions` values that `reg query ... /s` printed, in the order printed: of every interface, or of
 * those whose key is in `up`. Windows keeps what a network gave an interface after it has left it, and Chromium asks only the interfaces that are up.
 */
export function dhcpScriptAddresses (output: string | undefined, up?: ReadonlySet<string>): string[] {
  const addresses: string[] = []
  for (const value of printedValues(output)) {
    if (up !== undefined && !up.has(value.key)) continue
    if (value.name.toLowerCase() !== 'dhcpinterfaceoptions' || value.type !== 'REG_BINARY' || value.data.length > 2 * MOST_BLOB_BYTES || !/^(?:[0-9a-f]{2})*$/i.test(value.data)) continue
    const address = dhcpOptionText(Buffer.from(value.data, 'hex'))
    if (address !== undefined) addresses.push(address)
  }
  return addresses
}

/** The text of the value `name` that `reg query ... /v name` printed, trimmed; undefined where it is empty, not text, holds a control character, or is not there. */
export function registryText (output: string | undefined, name: string): string | undefined {
  const value = printedValues(output).find((one) => one.name.toLowerCase() === name.toLowerCase())
  if (value === undefined || (value.type !== 'REG_SZ' && value.type !== 'REG_EXPAND_SZ') || CONTROL.test(value.data)) return undefined
  const text = value.data.trim()
  return text === '' ? undefined : text
}
