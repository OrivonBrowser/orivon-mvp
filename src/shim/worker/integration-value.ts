// The value a logic component is called with and answers in (resources/wit/orivon-integration.wit, `value`): a table of nodes,
// because WIT has no recursive types, and the plain JavaScript values the browser holds. The component's answer is untrusted, so a
// table is checked whole before any node of it is expanded.

/** The shapes jco lifts and lowers `node` as: a variant is `{ tag, val }`. */
export type WitNode =
  | { readonly tag: 'nothing' }
  | { readonly tag: 'boolean', readonly val: boolean }
  | { readonly tag: 'integer', readonly val: bigint }
  | { readonly tag: 'number', readonly val: number }
  | { readonly tag: 'text', readonly val: string }
  | { readonly tag: 'bytes', readonly val: Uint8Array }
  | { readonly tag: 'array-of', readonly val: ArrayLike<number> }
  | { readonly tag: 'object-of', readonly val: ReadonlyArray<readonly [string, number]> }

export interface WitValue {
  readonly nodes: readonly WitNode[]
  readonly root: number
}

/** The most nodes one value may have: the most items a module's type may allow. */
export const MAX_NODES = 65_536
/** How deep containers may nest, a scalar counting as one more level. */
export const MAX_DEPTH = 8

const S64_MIN = -(2n ** 63n)
const S64_MAX = 2n ** 63n - 1n

/** A value that is not a table this language allows; the browser answers it `'invalid'`. */
export class ValueError extends Error {
  readonly code = 'invalid'
  constructor (message: string) {
    super(message)
    this.name = 'ValueError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The member indexes a container node lists, or undefined for a scalar. */
function membersOf (node: Record<string, unknown>): number[] | undefined {
  if (node.tag === 'array-of') {
    const list = node.val
    if (!Array.isArray(list) && !ArrayBuffer.isView(list)) throw new ValueError('an array node lists no members')
    if ((list as ArrayLike<unknown>).length > MAX_NODES) throw new ValueError('a container lists more members than a table holds')
    return Array.from(list as unknown as ArrayLike<unknown>, (member) => member as number)
  }
  if (node.tag === 'object-of') {
    if (!Array.isArray(node.val)) throw new ValueError('an object node lists no members')
    if (node.val.length > MAX_NODES) throw new ValueError('a container lists more members than a table holds')
    return (node.val as unknown[]).map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') throw new ValueError('an object member is not a name and an index')
      return pair[1] as number
    })
  }
  return undefined
}

/**
 * The checks before anything is expanded: a size, a root, nodes that all have a known tag, and the table rule. Every node except
 * `root` is listed exactly once, by a container at a lower index, so the table is a tree with no cycle, no shared node and no node
 * that is only reachable from outside it.
 */
function checkTable (table: unknown): { readonly nodes: Array<Record<string, unknown>>, readonly root: number } {
  if (!isRecord(table) || !Array.isArray(table.nodes) || typeof table.root !== 'number') throw new ValueError('not a table of nodes')
  const nodes = table.nodes as unknown[]
  const { root } = table as { root: number }
  if (nodes.length === 0 || nodes.length > MAX_NODES) throw new ValueError('a table holds between one and 65536 nodes')
  if (!Number.isInteger(root) || root < 0 || root >= nodes.length) throw new ValueError('the root is not a node of the table')
  const listed = new Uint8Array(nodes.length)
  nodes.forEach((node, index) => {
    if (!isRecord(node) || typeof node.tag !== 'string') throw new ValueError('a node has no tag')
    for (const member of membersOf(node) ?? []) {
      if (!Number.isInteger(member) || member <= index || member >= nodes.length) throw new ValueError('a container lists a node that is not after it')
      if (member === root) throw new ValueError('the root is listed by a container')
      if (listed[member] === 1) throw new ValueError('a node is listed twice')
      listed[member] = 1
    }
  })
  for (let index = 0; index < nodes.length; index += 1) {
    if (index !== root && listed[index] === 0) throw new ValueError('a node is listed by no container')
  }
  return { nodes: nodes as Array<Record<string, unknown>>, root }
}

function scalarOf (node: Record<string, unknown>): unknown {
  switch (node.tag) {
    case 'nothing': return null
    case 'boolean':
      if (typeof node.val !== 'boolean') break
      return node.val
    case 'integer': {
      const { val } = node
      if (typeof val !== 'bigint' || val < S64_MIN || val > S64_MAX) break
      if (val > BigInt(Number.MAX_SAFE_INTEGER) || val < BigInt(Number.MIN_SAFE_INTEGER)) throw new ValueError('an integer is beyond what a number holds exactly')
      return Number(val)
    }
    case 'number':
      if (typeof node.val !== 'number' || !Number.isFinite(node.val)) break
      return node.val
    case 'text':
      if (typeof node.val !== 'string') break
      return node.val
    case 'bytes':
      if (!(node.val instanceof Uint8Array)) break
      return node.val
    default:
      throw new ValueError(`unknown node ${String(node.tag)}`)
  }
  throw new ValueError(`a ${String(node.tag)} node carries the wrong kind of value`)
}

/** The plain JavaScript value a table stands for; throws `ValueError` for a table the language does not allow. */
export function fromTable (table: unknown): unknown {
  const { nodes, root } = checkTable(table)
  const expand = (index: number, depth: number): unknown => {
    if (depth > MAX_DEPTH) throw new ValueError('a value nests deeper than 8 levels')
    const node = nodes[index] as Record<string, unknown>
    const members = membersOf(node)
    if (members === undefined) return scalarOf(node)
    if (node.tag === 'array-of') return members.map((member) => expand(member, depth + 1))
    const object: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    for (const [name, member] of node.val as Array<[string, number]>) {
      if (Object.hasOwn(object, name)) throw new ValueError(`the name ${name} is listed twice`)
      object[name] = expand(member, depth + 1)
    }
    return object
  }
  return expand(root, 1)
}

function scalarNode (value: unknown): WitNode | undefined {
  if (value === null || value === undefined) return { tag: 'nothing' }
  if (typeof value === 'boolean') return { tag: 'boolean', val: value }
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) return { tag: 'integer', val: BigInt(value) }
    if (Number.isFinite(value)) return { tag: 'number', val: value }
    throw new ValueError('a number is not finite')
  }
  if (typeof value === 'bigint') {
    if (value < S64_MIN || value > S64_MAX) throw new ValueError('an integer is beyond 64 bits')
    return { tag: 'integer', val: value }
  }
  if (typeof value === 'string') return { tag: 'text', val: value }
  if (value instanceof Uint8Array) return { tag: 'bytes', val: value }
  return undefined
}

/** The table for a plain value: scalars, byte strings, arrays and plain objects. Throws `ValueError` for anything else. */
export function toTable (value: unknown): WitValue {
  const nodes: WitNode[] = [{ tag: 'nothing' }]
  const queue: Array<{ readonly index: number, readonly value: unknown, readonly depth: number }> = [{ index: 0, value, depth: 1 }]
  const allocate = (member: unknown, depth: number): number => {
    if (nodes.length >= MAX_NODES) throw new ValueError('a value holds more than 65536 nodes')
    nodes.push({ tag: 'nothing' })
    queue.push({ index: nodes.length - 1, value: member, depth })
    return nodes.length - 1
  }
  for (let head = 0; head < queue.length; head += 1) {
    const { index, value: current, depth } = queue[head] as (typeof queue)[number]
    if (depth > MAX_DEPTH) throw new ValueError('a value nests deeper than 8 levels')
    const scalar = scalarNode(current)
    if (scalar !== undefined) {
      nodes[index] = scalar
    } else if (Array.isArray(current)) {
      nodes[index] = { tag: 'array-of', val: current.map((member) => allocate(member, depth + 1)) }
    } else if (isRecord(current) && (Object.getPrototypeOf(current) === Object.prototype || Object.getPrototypeOf(current) === null)) {
      nodes[index] = { tag: 'object-of', val: Object.entries(current).map(([name, member]) => [name, allocate(member, depth + 1)] as const) }
    } else {
      throw new ValueError('a value is not a scalar, a byte string, an array or a plain object')
    }
  }
  return { nodes, root: 0 }
}
