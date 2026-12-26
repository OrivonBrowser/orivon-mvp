// A contract's code followed as the machine runs it, to say what a DELEGATECALL in it can reach. Pure over bytes; Noble is not even needed.
// The walk is path by path, never merged: a state is the place in the code and the whole stack, so a jump target the compiler computed
// stays a constant on every path that reaches it. What it cannot follow it says so and proves nothing. See DESIGN.md.

/**
 * What a trace may spend before it gives up: distinct states (a place and a stack) and instructions run in all. A trace of the whole
 * code takes about 15,000 states and 170,000 steps for the largest contract recorded; a trace of one selector's call takes under 200
 * states and 2,000 steps, which a contract of no ill will does not exceed by far. A contract built to spend the limit costs the main
 * process about a tenth of a second for each trace.
 */
export const TRACE_LIMITS = {
  whole: { states: 100_000, steps: 1_500_000 },
  call: { states: 20_000, steps: 100_000 }
} as const

/** `keccak-256("eip1967.proxy.implementation") - 1`: where an ERC-1967 proxy keeps its implementation. */
export const ERC1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'

/** A DELEGATECALL or CALLCODE a path reaches: where it is, and whether on every path that reached it its target was the contract's own address, or (for a DELEGATECALL) the word of the implementation slot. */
export interface Delegation {
  readonly at: number
  readonly toSelf: boolean
  readonly toImplementation: boolean
}

/** A trace that followed every path to its end, or one that stopped and so proves nothing: a jump it cannot resolve, a stack that ran dry, an instruction it does not know, or a limit. */
export type Trace =
  | { readonly complete: true, readonly delegations: readonly Delegation[], readonly writes: boolean, readonly states: number, readonly steps: number }
  | { readonly complete: false, readonly why: 'jump' | 'stack' | 'instruction' | 'limit' }

const MASK20 = (1n << 160n) - 1n
const WORD = (1n << 256n) - 1n
/** The top four bytes of a word: the selector, as `msg.sig` keeps it. */
const MASK_HEAD = 0xffffffffn << 224n
/** What the walk can say of a word on the stack: nothing, the address of the running contract, the first word of the calldata (its top four bytes known), what the implementation slot holds, or one of the constants numbered from `CONSTANT`. */
const UNKNOWN = 0
const SELF = 1
const CALL_HEAD = 2
const IMPLEMENTATION = 3
const CONSTANT = 4

const JUMP = 0x56
const JUMPI = 0x57
const JUMPDEST = 0x5b
const SLOAD = 0x54
const SSTORE = 0x55
const CALLCODE = 0xf2
const DELEGATECALL = 0xf4
const MAX_STACK = 1024
const HALTS: ReadonlySet<number> = new Set([0x00, 0xf3, 0xfd, 0xfe, 0xff])

/** How many words each instruction takes and gives back. PUSH, DUP, SWAP, ADDRESS and the jumps are read apart. */
const EFFECT = new Map<number, readonly [number, number]>()
const effect = (pops: number, pushes: number, ...ops: number[]): void => ops.forEach((op) => EFFECT.set(op, [pops, pushes]))
effect(0, 0, JUMPDEST)
effect(2, 1, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0a, 0x0b, 0x10, 0x11, 0x12, 0x13, 0x14, 0x16, 0x17, 0x18, 0x1a, 0x1b, 0x1c, 0x1d, 0x20)
effect(3, 1, 0x08, 0x09, 0xf0)
effect(1, 1, 0x15, 0x19, 0x1e, 0x31, 0x35, 0x3b, 0x3f, 0x40, 0x49, 0x51, 0x54, 0x5c)
effect(0, 1, 0x32, 0x33, 0x34, 0x36, 0x38, 0x3a, 0x3d, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x4a, 0x58, 0x59, 0x5a)
effect(3, 0, 0x37, 0x39, 0x3e, 0x5e)
effect(4, 0, 0x3c)
effect(1, 0, 0x50)
effect(2, 0, 0x52, 0x53, 0x55, 0x5d)
effect(4, 1, 0xf5)
effect(6, 1, DELEGATECALL, 0xfa)
effect(7, 1, 0xf1, CALLCODE)
for (let topics = 0; topics <= 4; topics++) effect(2 + topics, 0, 0xa0 + topics)

/**
 * Follows every path of `code` from its first instruction. With a `selector` (`0x` and eight hexadecimal digits) the first word of the
 * calldata carries it in its top four bytes, so the branches of a dispatcher on it resolve; without one, the calldata is unknown and
 * every branch is followed. A jump condition is followed one way only when it is a constant, which the walk computes through SHL, SHR,
 * SUB, AND, OR, EQ, LT, GT and ISZERO (an ADD of zero, a DIV by one and an EXP to zero keep their word; the rest give an unknown, so a counter never makes a loop unending).
 * The address given to a DELEGATECALL is the contract's own only when it is the ADDRESS instruction's word, kept through an AND with
 * a mask of 20 bytes, however it was copied on the stack.
 */
export function traceDelegations (code: Uint8Array, selector?: string, limits: { readonly states: number, readonly steps: number } = selector === undefined ? TRACE_LIMITS.whole : TRACE_LIMITS.call): Trace {
  const starts = new Uint8Array(code.length)
  for (let at = 0; at < code.length; at += 1 + pushSize(code[at] as number)) starts[at] = (code[at] === JUMPDEST ? 2 : 1)
  const constants: bigint[] = []
  const numbers = new Map<bigint, number>()
  const intern = (value: bigint): number => {
    let id = numbers.get(value)
    if (id === undefined) {
      id = CONSTANT + constants.length
      constants.push(value)
      numbers.set(value, id)
    }
    return id
  }
  const valueOf = (id: number): bigint | undefined => id >= CONSTANT ? constants[id - CONSTANT] : undefined
  const head = selector === undefined ? undefined : BigInt(selector)
  const bit = (yes: boolean): number => intern(yes ? 1n : 0n)

  /** The word an instruction gives back from the words it took, a constant only when every word it needs is one. */
  function fold (op: number, a: number, b: number): number {
    const x = valueOf(a)
    const y = valueOf(b)
    if (op === 0x35) return x === 0n && head !== undefined ? CALL_HEAD : UNKNOWN
    if (op === 0x1c && x !== undefined && b === CALL_HEAD && head !== undefined) return x >= 256n ? intern(0n) : x >= 224n ? intern(head >> (x - 224n)) : UNKNOWN
    // What an unoptimised build does to a word it loads from a slot: the slot plus nothing, and the word divided by 256 to the power of its offset, 0.
    if (op === 0x01 && (x === 0n || y === 0n)) return x === 0n ? b : a
    if (op === 0x0a && y === 0n) return intern(1n)
    if (op === 0x04 && y === 1n) return a
    if (op === SLOAD) return x === BigInt(ERC1967_IMPLEMENTATION_SLOT) ? IMPLEMENTATION : UNKNOWN
    if (op === 0x16 && ((a === SELF && y === MASK20) || (b === SELF && x === MASK20))) return SELF
    if (op === 0x16 && ((a === IMPLEMENTATION && y === MASK20) || (b === IMPLEMENTATION && x === MASK20))) return IMPLEMENTATION
    if (op === 0x16 && head !== undefined && ((a === CALL_HEAD && y === MASK_HEAD) || (b === CALL_HEAD && x === MASK_HEAD))) return intern(head << 224n)
    if (x === undefined || (y === undefined && op !== 0x15)) return UNKNOWN
    switch (op) {
      case 0x15: return bit(x === 0n)
      case 0x14: return bit(x === y)
      case 0x10: return bit(x < (y as bigint))
      case 0x11: return bit(x > (y as bigint))
      case 0x16: return intern(x & (y as bigint))
      case 0x17: return intern(x | (y as bigint))
      case 0x03: return intern((x - (y as bigint)) & WORD)
      case 0x1b: return intern(x >= 256n ? 0n : ((y as bigint) << x) & WORD)
      case 0x1c: return intern(x >= 256n ? 0n : (y as bigint) >> x)
      default: return UNKNOWN
    }
  }

  const seen = new Set<string>()
  const work: Array<{ readonly pc: number, readonly stack: readonly number[] }> = []
  const enqueue = (pc: number, stack: readonly number[]): boolean => {
    const key = `${String(pc)}:${stack.join(',')}`
    if (seen.has(key)) return true
    if (seen.size >= limits.states) return false
    seen.add(key)
    work.push({ pc, stack })
    return true
  }
  const reached = new Map<number, Delegation>()
  let writes = false
  let steps = 0
  enqueue(0, [])
  while (work.length > 0) {
    const item = work.pop() as { readonly pc: number, readonly stack: readonly number[] }
    const stack = item.stack.slice()
    let pc = item.pc
    for (;;) {
      if (pc >= code.length) break
      if (++steps > limits.steps) return { complete: false, why: 'limit' }
      const op = code[pc] as number
      const size = pushSize(op)
      if (op === 0x5f || size > 0) {
        let value = 0n
        for (let i = 0; i < size; i++) value = (value << 8n) | BigInt(code[pc + 1 + i] ?? 0)
        stack.push(intern(value))
        if (stack.length > MAX_STACK) break
        pc += 1 + size
        continue
      }
      if (op >= 0x80 && op <= 0x8f) {
        const depth = op - 0x7f
        if (stack.length < depth) return { complete: false, why: 'stack' }
        stack.push(stack[stack.length - depth] as number)
        if (stack.length > MAX_STACK) break
        pc += 1
        continue
      }
      if (op >= 0x90 && op <= 0x9f) {
        const depth = op - 0x8f
        if (stack.length <= depth) return { complete: false, why: 'stack' }
        const top = stack.length - 1
        const other = stack[top - depth] as number
        stack[top - depth] = stack[top] as number
        stack[top] = other
        pc += 1
        continue
      }
      if (op === 0x30) {
        stack.push(SELF)
        if (stack.length > MAX_STACK) break
        pc += 1
        continue
      }
      if (HALTS.has(op)) break
      const wanted = op === JUMP ? [1, 0] as const : op === JUMPI ? [2, 0] as const : EFFECT.get(op)
      if (wanted === undefined) return { complete: false, why: 'instruction' }
      if (stack.length < wanted[0]) return { complete: false, why: 'stack' }
      const taken = stack.splice(stack.length - wanted[0], wanted[0]).reverse()
      const first = taken[0] ?? UNKNOWN
      const second = taken[1] ?? UNKNOWN
      if (op === SSTORE) writes = true
      if (op === DELEGATECALL || op === CALLCODE) {
        const before = reached.get(pc)
        reached.set(pc, {
          at: pc,
          toSelf: (before?.toSelf ?? true) && op === DELEGATECALL && second === SELF,
          toImplementation: (before?.toImplementation ?? true) && op === DELEGATECALL && second === IMPLEMENTATION
        })
      }
      if (op === JUMP || op === JUMPI) {
        // A jump goes only where its condition can send it: a constant condition picks one way, an unknown one both.
        const condition = op === JUMPI ? valueOf(second) : 1n
        if ((condition === undefined || condition === 0n) && !enqueue(pc + 1, stack)) return { complete: false, why: 'limit' }
        if (condition === 0n) break
        const target = valueOf(first)
        if (target === undefined) return { complete: false, why: 'jump' }
        // A jump to anything but a JUMPDEST ends the call, as it does on the machine.
        if (target < BigInt(code.length) && starts[Number(target)] === 2 && !enqueue(Number(target), stack)) return { complete: false, why: 'limit' }
        break
      }
      if (wanted[1] > 0) stack.push(fold(op, first, second))
      if (stack.length > MAX_STACK) break
      pc += 1
    }
  }
  return { complete: true, delegations: [...reached.values()], writes, states: seen.size, steps }
}

/** The bytes of data a PUSH takes after it. */
function pushSize (op: number): number {
  return op >= 0x60 && op <= 0x7f ? op - 0x5f : 0
}
