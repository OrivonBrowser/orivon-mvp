// What the Open box accepts: a pointer (0x and 40 hexadecimal digits), an eth:// address (eth:// and a pointer), or a filename.
// A pointer is the file itself; a filename is a name anyone could have written first.

import { checkFilename, formatEthUrl, parseEthUrl } from './library/ethfs-library.js'

const POINTER = /^0x[0-9a-fA-F]{40}$/

/**
 * @typedef {{ kind: 'pointer', pointer: string } | { kind: 'filename', filename: string } | { kind: 'invalid', reason: string }} Target
 */

/** @param {string} text @returns {Target} */
export function parseTarget (text) {
  const given = text.trim()
  if (given === '') return { kind: 'invalid', reason: 'Type a pointer, an eth:// address or a filename.' }
  if (given.startsWith('eth://')) {
    const pointer = parseEthUrl(given)
    return pointer === undefined
      ? { kind: 'invalid', reason: 'An eth:// address is eth:// and a pointer: 0x and 40 hexadecimal digits, with nothing after it.' }
      : { kind: 'pointer', pointer }
  }
  if (POINTER.test(given)) return { kind: 'pointer', pointer: given.toLowerCase() }
  if (/^0x[0-9a-fA-F]*$/.test(given)) return { kind: 'invalid', reason: 'A pointer is 0x and 40 hexadecimal digits.' }
  try {
    checkFilename(given)
  } catch (error) {
    return { kind: 'invalid', reason: error instanceof Error ? error.message : 'That is not a filename EthFS keeps.' }
  }
  return { kind: 'filename', filename: given }
}

/** The text the browser's `readFile` takes for a target. @param {Exclude<Target, { kind: 'invalid' }>} target */
export function readArgument (target) {
  return target.kind === 'pointer' ? target.pointer : target.filename
}

/** @param {string} pointer */
export function addressOf (pointer) {
  return formatEthUrl(pointer)
}
