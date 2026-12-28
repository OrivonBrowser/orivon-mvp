// Hand-assembled WebAssembly decoders for the decoder host's tests: each follows the decoder ABI (memory, alloc,
// decode) and differs in the one thing a test needs.

function uleb (value: number): number[] {
  const out: number[] = []
  let rest = value
  do {
    let byte = rest & 0x7f
    rest = Math.floor(rest / 128)
    if (rest > 0) byte |= 0x80
    out.push(byte)
  } while (rest > 0)
  return out
}

function section (id: number, content: number[]): number[] {
  return [id, ...uleb(content.length), ...content]
}

const text = (value: string): number[] => [...new TextEncoder().encode(value)]
const named = (value: string): number[] => [...uleb(value.length), ...text(value)]

const HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
/** Where the decode export of the loop fixture spins. */
const LOOP_BODY = [0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00, 0x0b]
const TRAP_BODY = [0x00, 0x00, 0x0b]

export interface FixtureOptions {
  /** The decode function's body, locals first; by default it returns the pointer to the output. */
  readonly decodeBody?: readonly number[]
  /** The bytes the module holds at the output pointer; by default a length and `facts` as UTF-8. */
  readonly facts?: string
  readonly rawOutput?: readonly number[]
  /** The memory limits entry; by default one page minimum and two maximum. */
  readonly memory?: readonly number[]
  /** A section placed after the header, before everything else (an import section, say). */
  readonly first?: readonly number[]
  readonly exportName?: string
}

export function decoderModule (options: FixtureOptions = {}): Uint8Array {
  const facts = text(options.facts ?? 'Keep 1.2 kB')
  const output = options.rawOutput ?? [facts.length & 0xff, (facts.length >> 8) & 0xff, 0, 0, ...facts]
  const returnsOutput = [0x00, 0x41, 0x80, 0x10, 0x0b]
  const decodeBody = options.decodeBody ?? returnsOutput
  return Uint8Array.from([
    ...HEADER,
    ...(options.first ?? []),
    ...section(1, [2, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]),
    ...section(3, [2, 0, 1]),
    ...section(5, [1, ...(options.memory ?? [1, 1, 2])]),
    ...section(7, [3, ...named('memory'), 2, 0, ...named('alloc'), 0, 0, ...named(options.exportName ?? 'decode'), 0, 1]),
    ...section(10, [2, 4, 0x00, 0x41, 0x00, 0x0b, ...uleb(decodeBody.length), ...decodeBody]),
    ...section(11, [1, 0, 0x41, 0x80, 0x10, 0x0b, ...uleb(output.length), ...output])
  ])
}

export const goodDecoder = (facts?: string): Uint8Array => decoderModule(facts === undefined ? {} : { facts })
export const loopingDecoder = (): Uint8Array => decoderModule({ decodeBody: LOOP_BODY })
export const trappingDecoder = (): Uint8Array => decoderModule({ decodeBody: TRAP_BODY })
/** A decoder whose memory declares no maximum. */
export const unboundedDecoder = (): Uint8Array => decoderModule({ memory: [0, 1] })
/** A decoder that imports a function. */
export const importingDecoder = (): Uint8Array => decoderModule({ first: section(2, [1, ...named('env'), ...named('f'), 0, 0]) })
/** A decoder whose output claims more bytes than its memory holds. */
export const overlongDecoder = (): Uint8Array => decoderModule({ rawOutput: [0xff, 0xff, 0xff, 0x7f] })
