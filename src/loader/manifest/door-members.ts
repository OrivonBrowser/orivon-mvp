// The members of a door that a page of an older kind reads (contracts/crypto-integration.ts): the values it reads at once, whether the chain is reached, and the older ways to ask.
// Same stance as `./crypto-members.ts`: the input is adversarial and every name is drawn into a page, so each is held to an exact shape.

import { compact, present, requiredText, skip, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

const MAX_NAMES = 8
/** A member of an object a script can write. */
const MEMBER = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
/** The name of a request, or of an event: `wallet_connect`, `space:event`. */
const WORD = /^[A-Za-z0-9_$][A-Za-z0-9_$.:-]{0,63}$/
const FORBIDDEN: readonly string[] = ['__proto__', 'prototype', 'constructor']

export interface DoorBeside {
  readonly methods: readonly string[]
  readonly asks: readonly string[]
  readonly events: readonly string[]
}

function objectWith (value: unknown, at: string, keys: readonly string[]): Fields {
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, keys)
  if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
  return value
}

/** The entries of an object of at most `MAX_NAMES` names that `named` allows. */
function namesOf (value: unknown, at: string, named: RegExp): ReadonlyArray<readonly [string, unknown]> {
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const names = Object.keys(value)
  if (names.length === 0 || names.length > MAX_NAMES) reject(`${at} must hold 1 to ${String(MAX_NAMES)} names`)
  return names.map((name) => {
    if (!named.test(name) || name.split('.').some((part) => FORBIDDEN.includes(part))) reject(`${at} has a name that is none: ${describeValue(name)}`)
    return [name, present(value, name)] as const
  })
}

function word (value: unknown, at: string): string {
  return typeof value === 'string' && WORD.test(value) ? value : reject(`${at} must be letters, digits and _ $ . : - only, got ${describeValue(value)}`)
}

function words (raw: Fields, at: string, key: string): readonly string[] | undefined {
  return stringList(raw, at, key, (item, where) => { word(item, where) }, false, MAX_NAMES)
}

function eventOf (value: unknown, at: string, events: readonly string[]): string {
  const name = word(value, at)
  return events.includes(name) ? name : reject(`${at} must be an event of the door, got ${describeValue(name)}`)
}

const needsRequest = (methods: readonly string[], at: string): void => { if (!methods.includes('request')) reject(`${at} is for a door whose methods list request`) }

const isPlainValue = (value: unknown): boolean => typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= 200)

export function readValues (door: Fields, path: string, beside: DoorBeside): Fields | undefined {
  const raw = present(door, 'values')
  if (raw === undefined) return undefined
  const at = `${path}.values`
  needsRequest(beside.methods, at)
  return Object.fromEntries(namesOf(raw, at, MEMBER).map(([name, value]) => {
    const where = `${at}.${name}`
    const held = objectWith(value, where, ['read', 'also', 'clears', 'event', 'first'])
    const read = word(present(held, 'read'), `${where}.read`)
    if (beside.asks.includes(read)) reject(`${where}.read may not be a request that asks the person`)
    const { first } = held
    if (first !== undefined && first !== true) reject(`${where}.first must be true when it is there`)
    const event = present(held, 'event') === undefined ? undefined : eventOf(present(held, 'event'), `${where}.event`, beside.events)
    return [name, compact({ read, also: words(held, where, 'also'), clears: words(held, where, 'clears'), event, first })]
  }))
}

export function readConnection (door: Fields, path: string, beside: DoorBeside, values: Fields | undefined): Fields | undefined {
  const raw = present(door, 'connection')
  if (raw === undefined) return undefined
  const at = `${path}.connection`
  const held = objectWith(raw, at, ['says', 'value', 'up', 'down'])
  const says = requiredText(held, at, 'says', 64)
  if (!MEMBER.test(says) || FORBIDDEN.includes(says)) reject(`${at}.says must be a name, got ${describeValue(says)}`)
  const value = requiredText(held, at, 'value', 64)
  if (values === undefined || !Object.hasOwn(values, value)) reject(`${at}.value must be a name of values, got ${describeValue(value)}`)
  return { says, value, up: eventOf(present(held, 'up'), `${at}.up`, beside.events), down: eventOf(present(held, 'down'), `${at}.down`, beside.events) }
}

function readNow (value: unknown, at: string, values: Fields): Fields {
  const held = objectWith(value, at, ['value', 'list', 'answer', 'sends'])
  const kinds = ['value', 'list', 'answer'].filter((key) => present(held, key) !== undefined)
  if (kinds.length !== 1) reject(`${at} needs one of value, list and answer`)
  const { sends, answer } = held
  if (sends !== undefined && (sends !== true || kinds[0] !== 'answer')) reject(`${at}.sends must be true, beside an answer`)
  if (kinds[0] === 'answer') {
    if (!isPlainValue(answer)) reject(`${at}.answer must be a string, a number or a boolean, got ${describeValue(answer)}`)
    return compact({ answer, sends })
  }
  const key = kinds[0] as 'value' | 'list'
  const name = requiredText(held, at, key, 64)
  const found = Object.hasOwn(values, name) ? values[name] as Fields : undefined
  if (found === undefined || (key === 'list' && found['first'] !== true)) reject(`${at}.${key} must be a name of values, and of a first one for a list, got ${describeValue(name)}`)
  return { [key]: name }
}

export function readOlder (door: Fields, path: string, beside: DoorBeside, values: Fields | undefined): Fields | undefined {
  const raw = present(door, 'older')
  if (raw === undefined) return undefined
  const at = `${path}.older`
  const held = objectWith(raw, at, ['enable', 'send', 'now', 'resolves'])
  const enable = present(held, 'enable') === undefined ? undefined : word(present(held, 'enable'), `${at}.enable`)
  const { send } = held
  if (send !== undefined && send !== true) reject(`${at}.send must be true when it is there`)
  if (enable !== undefined || send !== undefined) needsRequest(beside.methods, at)
  const now = present(held, 'now')
  if (now !== undefined && send !== true) reject(`${at}.now is for a door with send`)
  const resolves = present(held, 'resolves')
  return compact({
    enable,
    send,
    now: now === undefined
      ? undefined
      : Object.fromEntries(namesOf(now, `${at}.now`, WORD).map(([name, value]) => [name, readNow(value, `${at}.now.${name}`, values ?? {})])),
    resolves: resolves === undefined
      ? undefined
      : Object.fromEntries(namesOf(resolves, `${at}.resolves`, /^[A-Za-z_$][A-Za-z0-9_$]{0,63}(?:\.[A-Za-z_$][A-Za-z0-9_$]{0,63})?$/).map(([name, value]) => {
        if (!isPlainValue(value)) reject(`${at}.resolves.${name} must be a string, a number or a boolean, got ${describeValue(value)}`)
        return [name, value]
      }))
  })
}

/** The members these add to the object a page holds, beside its functions and constants. */
export function addedMembers (values: Fields | undefined, connection: Fields | undefined, older: Fields | undefined): readonly string[] {
  return [
    ...Object.keys(values ?? {}),
    ...(connection === undefined ? [] : [connection['says'] as string]),
    ...(older?.['enable'] === undefined ? [] : ['enable']),
    ...(older?.['send'] === undefined ? [] : ['send', 'sendAsync']),
    ...Object.keys((older?.['resolves'] ?? {}) as Fields)
  ]
}
