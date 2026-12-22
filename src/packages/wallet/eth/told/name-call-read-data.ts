// The call data of a view function a declaration names, written from the arguments of the call being signed and from the signer: the
// browser's own question to the person's node, never a page's. A closed set of argument types, because a declaration may name no other
// (`name-call-check.ts`), written in the one layout the strict reader (`../abi-read.ts`) accepts back. Pure; noble only.
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import type { NameCallRead } from '../../../../contracts/integrations.js'
import { parseSignature, selectorOf } from '../../../../wallet/eth/abi-read.js'
import type { AbiType, AbiValue } from '../../../../wallet/eth/abi-read.js'

const WORD = 32
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

/** What a read's arguments are made of: the parts of the call being signed, and the signer. */
export interface ReadParts {
  readonly name?: AbiValue | undefined
  readonly key?: AbiValue | undefined
  readonly token?: AbiValue | undefined
  readonly signer: string
}

const leftPadded = (bytes: Uint8Array): Uint8Array => {
  const out = new Uint8Array(WORD)
  out.set(bytes, WORD - bytes.length)
  return out
}

const rightPadded = (bytes: Uint8Array): Uint8Array => bytes.length % WORD === 0 ? bytes : concatBytes(bytes, new Uint8Array(WORD - (bytes.length % WORD)))

const wordOfNumber = (value: bigint): Uint8Array => hexToBytes(value.toString(16).padStart(WORD * 2, '0'))

/** One argument as the ABI lays it out: a word in the head, or an offset there and the length and padded bytes in the tail. */
type Laid = { readonly kind: 'word', readonly word: Uint8Array } | { readonly kind: 'tail', readonly tail: Uint8Array }

const sized = (bytes: Uint8Array): Laid => ({ kind: 'tail', tail: concatBytes(wordOfNumber(BigInt(bytes.length)), rightPadded(bytes)) })

function laid (type: AbiType, value: AbiValue): Laid | undefined {
  if (type.kind === 'address' && value.kind === 'address' && ADDRESS.test(value.value)) return { kind: 'word', word: leftPadded(hexToBytes(value.value.slice(2))) }
  if (type.kind === 'uint' && type.bits === 256 && value.kind === 'uint' && value.value >= 0n && value.value < 2n ** 256n) return { kind: 'word', word: wordOfNumber(value.value) }
  if (type.kind === 'fixed-bytes' && type.size === 32 && value.kind === 'fixed-bytes' && value.value.length === 66) return { kind: 'word', word: hexToBytes(value.value.slice(2)) }
  if (type.kind === 'bytes' && value.kind === 'bytes') return sized(value.value)
  if (type.kind === 'string' && value.kind === 'string') return sized(utf8ToBytes(value.value))
  return undefined
}

/** The call data of `read` for `parts`, or undefined when an argument is missing, is not of the type the signature gives it, or the signature is not one the browser reads. */
export function readCallData (read: NameCallRead, parts: ReadParts): Uint8Array | undefined {
  const signature = parseSignature(read.signature)
  if (!signature.ok || signature.types.length !== read.args.length) return undefined
  const arranged: Laid[] = []
  for (const [at, ref] of read.args.entries()) {
    const value: AbiValue | undefined = ref === 'signer' ? { kind: 'address', value: parts.signer } : parts[ref]
    const type = signature.types[at]
    const one = value === undefined || type === undefined ? undefined : laid(type, value)
    if (one === undefined) return undefined
    arranged.push(one)
  }
  const tails: Uint8Array[] = []
  let next = WORD * arranged.length
  const heads = arranged.map((one) => {
    if (one.kind === 'word') return one.word
    tails.push(one.tail)
    const offset = wordOfNumber(BigInt(next))
    next += one.tail.length
    return offset
  })
  return concatBytes(hexToBytes(selectorOf(read.signature).slice(2)), ...heads, ...tails)
}
