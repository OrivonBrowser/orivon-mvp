// The arguments of an auto-mode path: `/balanceOf/0xd8da...`, one segment each. A segment is `type!value`, or untyped and detected
// by the first rule that matches. An address is written as 0x and 40 digits. A name is never an argument: looking one up would be a
// request to the servers of a resolver a page chose, so the client refuses it and asks for the address.

import { parseType, AbiError, type AbiType } from './abi.js'
import { invalid } from './host.js'
import { percentDecode } from './percent.js'

export interface Argument {
  readonly type: AbiType
  readonly value: unknown
}

/** The scalar type a `type!` prefix names. */
function scalarType (text: string): AbiType {
  try {
    const type = parseType(text)
    if (type.kind !== 'array' && type.kind !== 'tuple') return type
  } catch (error) {
    if (!(error instanceof AbiError)) throw error
  }
  throw invalid('type', { type: text.slice(0, 64) })
}

function typedArgument (type: AbiType, text: string): Argument {
  switch (type.kind) {
    case 'uint':
      if (text.startsWith('-')) throw invalid('argument', { detail: 'a negative number for an unsigned type' })
      if (!/^\d+$/.test(text)) throw invalid('argument', { detail: 'not a number' })
      return { type, value: BigInt(text) }
    case 'int':
      if (!/^-?\d+$/.test(text)) throw invalid('argument', { detail: 'not a number' })
      return { type, value: BigInt(text) }
    case 'bool':
      if (text !== 'true' && text !== 'false') throw invalid('argument', { detail: 'not true or false' })
      return { type, value: text === 'true' }
    case 'address':
      if (!/^0x[0-9a-fA-F]{40}$/.test(text)) throw invalid('name-argument')
      return { type, value: text.toLowerCase() }
    case 'bytes':
      if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(text)) throw invalid('argument', { detail: 'not 0x and whole bytes of hex' })
      return { type, value: text }
    case 'bytesN':
      if (!new RegExp(`^0x[0-9a-fA-F]{${type.size * 2}}$`).test(text)) throw invalid('argument', { detail: `not ${type.size} bytes of hex` })
      return { type, value: text }
    default:
      return { type, value: text }
  }
}

/** Digits are a uint256, 0x and 64 hex digits a bytes32, 0x and 40 an address, 0x and any other whole bytes a bytes, true and false a bool. Anything else is a name, which is refused. */
function detectedArgument (text: string): Argument {
  if (text === '') throw invalid('argument', { detail: 'empty' })
  if (/^\d+$/.test(text)) return typedArgument(parseType('uint256'), text)
  if (/^0x[0-9a-fA-F]{64}$/.test(text)) return typedArgument(parseType('bytes32'), text)
  if (/^0x[0-9a-fA-F]{40}$/.test(text)) return typedArgument(parseType('address'), text)
  if (/^0x(?:[0-9a-fA-F]{2})*$/.test(text)) return typedArgument(parseType('bytes'), text)
  if (text === 'true' || text === 'false') return typedArgument(parseType('bool'), text)
  throw invalid('name-argument')
}

/** One path segment as written. */
export function readArgument (segment: string): Argument {
  const text = percentDecode(segment)
  const bang = text.indexOf('!')
  return bang < 0 ? detectedArgument(text) : typedArgument(scalarType(text.slice(0, bang)), text.slice(bang + 1))
}
