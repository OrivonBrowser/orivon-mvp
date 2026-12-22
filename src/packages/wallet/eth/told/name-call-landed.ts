// Whether an answer of a declared `now` read is the record a call that sets or clears a record leaves, so that the browser can tell when a signed change has been mined.
// Pure, and imports nothing but its siblings, like the reader of the sheet it serves (`name-calls.ts`).
import type { NameCallFunction, NameCallRead } from '../../../../contracts/integrations.js'
import { decodeArguments } from '../../../../wallet/eth/abi-read.js'
import type { AbiType, AbiValue } from '../../../../wallet/eth/abi-read.js'

type RecordReturns = Extract<NameCallRead['returns'], 'address' | 'text' | 'contenthash' | 'bytes32'>

const RECORD_TYPES: Readonly<Record<RecordReturns, AbiType>> = {
  address: { kind: 'address' }, text: { kind: 'string' }, contenthash: { kind: 'bytes' }, bytes32: { kind: 'fixed-bytes', size: 32 }
}

/** The answer of each kind of record when there is none. */
const EMPTY_RECORD: Readonly<Record<RecordReturns, AbiValue>> = {
  address: { kind: 'address', value: `0x${'0'.repeat(40)}` },
  text: { kind: 'string', value: '' },
  contenthash: { kind: 'bytes', value: new Uint8Array() },
  bytes32: { kind: 'fixed-bytes', value: `0x${'0'.repeat(64)}` }
}

const isRecordKind = (returns: NameCallRead['returns']): returns is RecordReturns => returns in RECORD_TYPES

function sameValue (left: AbiValue, right: AbiValue): boolean {
  switch (left.kind) {
    case 'address': case 'fixed-bytes': return (right.kind === 'address' || right.kind === 'fixed-bytes') && right.kind === left.kind && left.value.toLowerCase() === right.value.toLowerCase()
    case 'string': return right.kind === 'string' && left.value === right.value
    case 'bytes': return right.kind === 'bytes' && left.value.length === right.value.length && left.value.every((byte, at) => byte === right.value[at])
    default: return false
  }
}

/** The record a call leaves, in the kind its `now` read answers in: the value a `set-record` gives when it is of that kind, the empty record for a `clear-record`, and none for any other call. */
function recordLeft (fn: NameCallFunction, values: readonly AbiValue[], returns: RecordReturns): AbiValue | undefined {
  if (fn.shape === 'clear-record') return EMPTY_RECORD[returns]
  if (fn.shape !== 'set-record') return undefined
  const at = fn.args.findIndex((arg) => arg.role === 'value')
  const arg = fn.args[at]
  return arg?.role === 'value' && arg.as === returns ? values[at] : undefined
}

/** Whether an answer of the declared `now` read is the record the call leaves; undefined when the call is not one that changes a record, or the browser cannot say what it leaves. */
export function landedOf (fn: NameCallFunction, values: readonly AbiValue[]): ((answer: Uint8Array) => boolean) | undefined {
  const returns = fn.now?.returns
  if (returns === undefined || !isRecordKind(returns)) return undefined
  const left = recordLeft(fn, values, returns)
  if (left === undefined) return undefined
  return (answer) => {
    const decoded = decodeArguments([RECORD_TYPES[returns]], answer)
    const got = decoded.ok ? decoded.values[0] : undefined
    return got !== undefined && sameValue(got, left)
  }
}
