// What the browser answers a page whose site holds nothing of a door's coin, from the door's own data (`quiet`), with the Crypto not asked: it learns nothing of the page, can tell it nothing, and
// the page reads the same in a private window, where the Crypto may be kept out. A number a chain says is read by the browser for no site, as every window can.
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import type { PageDoor, PageDoorError, QuietAnswer, QuietRead } from '../../contracts/index.js'
import type { PlainValue } from '../../wallet/crypto.js'
import type { DoorEvent } from './page-door-events.js'

/** An answer that holds the number the page names against the one the chain says. */
type Naming = Extract<QuietAnswer, { readonly named: string }>

export interface QuietReply {
  readonly reply: CompatReply
  /** What the page counts as told, which a later event is measured against. */
  readonly told?: PlainValue
  /** The site is to hold nothing more of the door's codes. */
  readonly disconnects?: true
}

const failed = (error: PageDoorError): QuietReply => ({ reply: { ok: false, code: error.code, message: error.message } })

/** The end of a request that asks, for a page that may be told nothing of what the Crypto said: whether the person was asked is all it can tell. */
export const withheld = (door: PageDoor, asked: boolean): CompatReply => failed(asked ? door.declined : door.quiet?.malformed ?? door.declined).reply

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** The first parameter of a call: of `request({ method, params })`, of `request(method, params)`, or of the function itself. */
function firstParameter (method: string, args: readonly unknown[]): unknown {
  if (method !== 'request') return args[0]
  const params = record(args[0])?.['params'] ?? args[1]
  return Array.isArray(params) ? params[0] as unknown : params
}

const written = (value: number, as: QuietRead['as']): number | string => as === 'number' ? value : as === 'decimal' ? String(value) : `0x${value.toString(16)}`

/** Whether `value` is a whole number written as `as` says, the first digit of it not a zero. */
const isWritten = (value: unknown, as: QuietRead['as']): boolean =>
  as === 'number' ? Number.isSafeInteger(value) : typeof value === 'string' && (as === 'decimal' ? /^[1-9][0-9]{0,15}$/ : /^0x[1-9a-f][0-9a-f]{0,15}$/i).test(value)

export async function quietAnswer (door: PageDoor, name: string, request: { readonly method: string, readonly args: readonly unknown[] }, read: (read: QuietRead) => Promise<number>): Promise<QuietReply> {
  const answers = door.quiet?.answers ?? {}
  const answer = Object.hasOwn(answers, name) ? answers[name] : undefined
  if (answer === undefined) return failed(door.quiet?.unknown ?? door.absent)
  if (!('read' in answer)) {
    if ('error' in answer) return failed(answer.error)
    return { reply: { ok: true, result: answer.value }, ...(answer.told === undefined ? {} : { told: answer.told as PlainValue }), ...(answer.disconnects === undefined ? {} : { disconnects: true }) }
  }
  const { as } = answer.read
  const naming = 'named' in answer ? answer as Naming : undefined
  const claimed = naming === undefined ? undefined : record(firstParameter(request.method, request.args))?.[naming.named]
  if (naming !== undefined && !isWritten(claimed, as)) return { reply: withheld(door, false) }
  let value: number
  try {
    value = await read(answer.read)
  } catch {
    return failed(door.absent)
  }
  if (naming !== undefined) return (typeof claimed === 'string' ? claimed.toLowerCase() : claimed) === written(value, as) ? { reply: { ok: true, result: naming.value } } : failed(naming.error)
  const told = 'told' in answer ? answer.told : undefined
  return { reply: { ok: true, result: written(value, as) }, ...(told === undefined ? {} : { told: { [told]: value } }) }
}

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/** What a listener of such a page is owed: once, that its site lost what it held, when the page was last told otherwise. */
export function quietWatch (door: PageDoor, told: PlainValue): { readonly events: readonly DoorEvent[], readonly told: PlainValue | undefined } {
  const left = door.quiet?.left
  if (left === undefined) return { events: [], told: undefined }
  const before = record(told) ?? {}
  const lost = Object.entries(left.told).some(([name, value]) => Object.hasOwn(before, name) && !same(value, before[name]))
  return { events: lost ? left.events : [], told: left.told as PlainValue }
}
