import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { checkResult, streamChecker } from '../call-shape.js'
import type { FunctionSpec } from '../module-format.js'
import { moduleJson, streamModuleJson } from './module-fixture.js'

/** A function that streams byte items up to 200 000 bytes and ends with a byte string of up to 200 000. */
function chunks (): FunctionSpec {
  const module = streamModuleJson()
  module.functions.watchBlocks.result = {
    kind: 'stream',
    item: { kind: 'bytes', maxBytes: 200_000 },
    final: { kind: 'bytes', maxBytes: 200_000 }
  }
  return module.functions.watchBlocks as FunctionSpec
}

const heights = (): FunctionSpec => streamModuleJson().functions.watchBlocks as FunctionSpec
const bytes = (length: number): Uint8Array => new Uint8Array(length)

describe('streamChecker', () => {
  it('is for a function that streams and for no other', () => {
    expect(streamChecker(heights())).not.toBeNull()
    expect(streamChecker(moduleJson().functions.getBlockHeight as FunctionSpec)).toBeNull()
  })

  it('accepts an item of the declared shape and counts its bytes', () => {
    expect(streamChecker(heights())?.item(7)).toEqual({ ok: true, bytes: 8 })
  })

  it('refuses an item that breaks its shape, as a shape and not as a size', () => {
    const result = streamChecker(heights())?.item('seven')
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('item') })
  })

  it('refuses an item past the bytes one item may carry as too big, and takes one of exactly that size', () => {
    expect(streamChecker(chunks())?.item(bytes(USE_LIMITS.streamItemBytes))).toMatchObject({ ok: true })
    expect(streamChecker(chunks())?.item(bytes(USE_LIMITS.streamItemBytes + 1))).toEqual({ ok: false, reason: expect.stringContaining('item'), tooBig: true })
  })

  it('refuses the item that takes the items so far past the bytes a stream may carry in all', () => {
    const checker = streamChecker(chunks())
    const fits = USE_LIMITS.streamTotalBytes / USE_LIMITS.streamItemBytes
    for (let sent = 0; sent < fits; sent += 1) expect(checker?.item(bytes(USE_LIMITS.streamItemBytes))).toMatchObject({ ok: true })
    expect(checker?.item(bytes(1))).toEqual({ ok: false, reason: expect.stringContaining('in all'), tooBig: true })
  })

  it('does not count an item it refused', () => {
    const checker = streamChecker(chunks())
    expect(checker?.item(bytes(USE_LIMITS.streamItemBytes + 1))).toMatchObject({ ok: false })
    expect(checker?.item(bytes(USE_LIMITS.streamItemBytes))).toMatchObject({ ok: true })
  })

  it('checks the final value against its own type', () => {
    expect(streamChecker(heights())?.final({ sent: 2 })).toMatchObject({ ok: true })
    expect(streamChecker(heights())?.final(2)).toEqual({ ok: false, reason: expect.stringContaining('final') })
    expect(streamChecker(heights())?.final({ sent: 2, extra: 1 })).toMatchObject({ ok: false })
  })

  it('holds the final value to what the items left of the bytes a stream may carry in all, and not to the item bound', () => {
    const checker = streamChecker(chunks())
    const items = USE_LIMITS.streamTotalBytes / USE_LIMITS.streamItemBytes - 1
    for (let sent = 0; sent < items; sent += 1) checker?.item(bytes(USE_LIMITS.streamItemBytes))
    expect(checker?.final(bytes(USE_LIMITS.streamItemBytes))).toMatchObject({ ok: true })
    expect(checker?.final(bytes(USE_LIMITS.streamItemBytes + 1))).toEqual({ ok: false, reason: expect.stringContaining('in all'), tooBig: true })
  })

  it('takes a final value larger than one item may be, when the stream carried little else', () => {
    expect(streamChecker(chunks())?.final(bytes(USE_LIMITS.streamItemBytes * 2))).toMatchObject({ ok: true })
  })
})

describe('checkResult for a function that streams', () => {
  it('never takes one value for the answer: the items and the final value are checked one by one', () => {
    expect(checkResult(heights(), { sent: 1 })).toEqual({ ok: false, reason: expect.stringContaining('stream') })
  })
})
