// The `quiet` member of a door (contracts/crypto-integration.ts): what the browser answers a page whose site holds nothing of the coin. The same stance as the rest of the manifest: each
// value is plain data within a bound, no name reaches a prototype, and a read is one of a chain's nodes by shape; which function it is, is checked at install
// (`main/integrations/door-reads.ts`) and again before it is made.
import { checkStandardCode, compact, present, requiredText, skip } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

const MAX_ANSWERS = 64
const MAX_LEFT_EVENTS = 8
const MAX_VALUE_CHARS = 4_096
/** The whole member: the doors of a profile are kept in one file, which a private window reads (`main/wallet/page-doors.ts`). */
const MAX_QUIET_CHARS = 16_384
const MAX_DEPTH = 8
/** The name of a request: a method inside `request`, or a function of the door by its dotted name. */
const REQUEST = /^[A-Za-z0-9_$][A-Za-z0-9_$.:-]{0,63}$/
const MEMBER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const FORBIDDEN: readonly string[] = ['__proto__', 'prototype', 'constructor']
const WRITTEN: readonly unknown[] = ['number', 'decimal', '0x-hex']

function objectWith (value: unknown, at: string, keys: readonly string[]): Fields {
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, keys)
  if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
  return value
}

function isPlain (value: unknown, depth = 0): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return true
  if (depth >= MAX_DEPTH) return false
  if (Array.isArray(value)) return value.every((each) => isPlain(each, depth + 1))
  return isRecord(value) && Object.keys(value).every((name) => !FORBIDDEN.includes(name) && isPlain(value[name], depth + 1))
}

function plain (value: unknown, at: string): unknown {
  if (!isPlain(value) || JSON.stringify(value).length > MAX_VALUE_CHARS) reject(`${at} must be plain data of at most ${String(MAX_VALUE_CHARS)} characters`)
  return value
}

function told (value: unknown, at: string): unknown {
  if (!isRecord(value)) reject(`${at} must be an object, got ${describeValue(value)}`)
  return plain(value, at)
}

function member (value: unknown, at: string): string {
  return typeof value === 'string' && MEMBER.test(value) && !FORBIDDEN.includes(value) ? value : reject(`${at} must be the name of a member, got ${describeValue(value)}`)
}

function readRead (value: unknown, at: string): Fields {
  const read = objectWith(value, at, ['code', 'fn', 'as'])
  const code = requiredText(read, at, 'code')
  checkStandardCode(code, `${at}.code`)
  if (!WRITTEN.includes(read['as'])) reject(`${at}.as must be "number", "decimal" or "0x-hex", got ${describeValue(read['as'])}`)
  return { code, fn: member(read['fn'], `${at}.fn`), as: read['as'] }
}

export interface QuietBeside {
  readonly asks: readonly string[]
  readonly events: readonly string[]
  readonly error: (raw: Fields, path: string, key: string) => Fields
}

function readAnswer (value: unknown, at: string, error: QuietBeside['error']): Fields {
  const answer = objectWith(value, at, ['value', 'told', 'error', 'read', 'named', 'disconnects'])
  const has = (key: string): boolean => present(answer, key) !== undefined
  const { disconnects } = answer
  if (disconnects !== undefined && (disconnects !== true || has('read') || has('error'))) reject(`${at}.disconnects must be true, and is for an answer with a value`)
  if (has('read')) {
    const read = readRead(present(answer, 'read'), `${at}.read`)
    if (!has('named')) {
      if (has('value') || has('error')) reject(`${at} answers what it reads, so it has no value and no error of its own`)
      return compact({ read, told: has('told') ? member(present(answer, 'told'), `${at}.told`) : undefined })
    }
    if (!Object.hasOwn(answer, 'value') || has('told')) reject(`${at} needs the value a page reads when it names the number, and tells nothing`)
    return { read, named: member(present(answer, 'named'), `${at}.named`), value: plain(answer['value'], `${at}.value`), error: error(answer, at, 'error') }
  }
  if (has('named')) reject(`${at}.named is for an answer that reads`)
  if (has('error')) {
    if (Object.hasOwn(answer, 'value') || has('told')) reject(`${at} has a value and an error`)
    return { error: error(answer, at, 'error') }
  }
  return { ...(Object.hasOwn(answer, 'value') ? { value: plain(answer['value'], `${at}.value`) } : {}), ...(has('told') ? { told: told(present(answer, 'told'), `${at}.told`) } : {}), ...(disconnects === true ? { disconnects } : {}) }
}

function readAnswers (raw: Fields, path: string, beside: QuietBeside): Fields | undefined {
  const value = present(raw, 'answers')
  if (value === undefined) return undefined
  const at = `${path}.answers`
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const names = Object.keys(value)
  if (names.length > MAX_ANSWERS) reject(`${at} must hold at most ${String(MAX_ANSWERS)} requests`)
  return Object.fromEntries(names.map((name) => {
    if (!REQUEST.test(name) || FORBIDDEN.includes(name)) reject(`${at} names a request that is not one: ${describeValue(name)}`)
    if (beside.asks.includes(name)) reject(`${at}.${name} is a request that asks the person, so it has no answer of its own`)
    return [name, readAnswer(value[name], `${at}.${name}`, beside.error)]
  }))
}

function readLeft (raw: Fields, path: string, events: readonly string[]): Fields | undefined {
  const value = present(raw, 'left')
  if (value === undefined) return undefined
  const at = `${path}.left`
  const left = objectWith(value, at, ['events', 'told'])
  const list = present(left, 'events')
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_LEFT_EVENTS) return reject(`${at}.events must be a list of 1 to ${String(MAX_LEFT_EVENTS)}, got ${describeValue(list)}`)
  return {
    events: list.map((each: unknown, index) => {
      const event = objectWith(each, `${at}.events[${String(index)}]`, ['name', 'value'])
      const name = requiredText(event, `${at}.events[${String(index)}]`, 'name', 64)
      if (!events.includes(name)) reject(`${at}.events[${String(index)}].name must be an event of the door, got ${describeValue(name)}`)
      return { name, value: plain(event['value'] ?? null, `${at}.events[${String(index)}].value`) }
    }),
    told: told(present(left, 'told'), `${at}.told`)
  }
}

export function readQuiet (door: Fields, path: string, beside: QuietBeside): Fields | undefined {
  const value = present(door, 'quiet')
  if (value === undefined) return undefined
  const at = `${path}.quiet`
  const quiet = objectWith(value, at, ['answers', 'unknown', 'malformed', 'left'])
  if (JSON.stringify(quiet).length > MAX_QUIET_CHARS) reject(`${at} must be at most ${String(MAX_QUIET_CHARS)} characters`)
  return compact({
    answers: readAnswers(quiet, at, beside),
    unknown: present(quiet, 'unknown') === undefined ? undefined : beside.error(quiet, at, 'unknown'),
    malformed: present(quiet, 'malformed') === undefined ? undefined : beside.error(quiet, at, 'malformed'),
    left: readLeft(quiet, at, beside.events)
  })
}
