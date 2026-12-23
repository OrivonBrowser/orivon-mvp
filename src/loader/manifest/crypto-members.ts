// The three members a Crypto declaration adds beside its codes (contracts/crypto-integration.ts): the names pages find the coin under, what can be held and paid with it, and the node
// functions the browser sends its signed transactions through. What each named code and function is, is checked at install (`main/integrations/crypto-nodes.ts`). Same
// stance as the rest of the manifest: the input is adversarial, and the names of a door are drawn into a page, so every one is held to an exact shape.

import { checkStandardCode, compact, optionalText, present, requiredText, skip, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

const MAX_DOORS = 4
const MAX_METHODS = 32
const MAX_CONSTANTS = 16
const MAX_EVENTS = 16
const MAX_ASKS = 32
const MAX_ASSETS = 64
const MAX_SENDS = 8
const MAX_DOOR_CODES = 8
const MAX_TITLE = 60
const MAX_MESSAGE = 200
const MAX_DECIMALS = 36

const PART = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
/** What would reach an object's prototype in place of a member of it. */
const FORBIDDEN: readonly string[] = ['__proto__', 'prototype', 'constructor']
/** The members a door with events is given by the browser, which its own functions may not be. */
const LISTENER_MEMBERS: readonly string[] = ['on', 'off', 'addListener', 'removeListener', 'removeAllListeners']
/** An event name, a method of a request and an entry of a list: `namespace:announce`, `wallet_connect`. */
const WORD = /^[A-Za-z0-9_$][A-Za-z0-9_$.:-]{0,63}$/
const RDNS = /^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,7}$/
const FUNCTION = /^[a-z][A-Za-z0-9]{0,63}$/
const TAKES: readonly unknown[] = ['bytes', 'hex', '0x-hex']
/** A symbol, and after `@` the test network it is on. */
const ASSET = /^[A-Za-z0-9][A-Za-z0-9.+$-]{0,31}(?:@[a-z0-9-]{1,32})?$/

/** A name of one or two parts, `member` or `object.member`, each a name a script can write and none reaching a prototype. */
function checkDotted (name: string, at: string): void {
  const parts = name.split('.')
  if (parts.length > 2 || parts.some((part) => !PART.test(part) || FORBIDDEN.includes(part))) reject(`${at} must be a name such as name or object.name, got ${describeValue(name)}`)
}

function checkWord (value: string, at: string): void {
  if (!WORD.test(value)) reject(`${at} must be letters, digits and _ $ . : - only, at most 64 characters, got ${describeValue(value)}`)
}

/** `value` as an object holding only `keys`; a key this build does not have skips the entry. */
function objectWith (value: unknown, at: string, keys: readonly string[]): Fields {
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, keys)
  if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
  return value
}

/** A non-empty array of at most `max` items, or undefined when the member is absent. */
function arrayOf (raw: Fields, path: string, key: string, max: number): readonly unknown[] | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > max) reject(`${path}.${key} must be a list of 1 to ${String(max)}, got ${describeValue(value)}`)
  return value
}

function readError (raw: Fields, path: string, key: string): Fields {
  const at = `${path}.${key}`
  const value = objectWith(present(raw, key), at, ['code', 'message'])
  const code = present(value, 'code')
  if (!(typeof code === 'number' && Number.isSafeInteger(code)) && !(typeof code === 'string' && WORD.test(code))) reject(`${at}.code must be a whole number or a word, got ${describeValue(code)}`)
  return { code, message: requiredText(value, at, 'message', MAX_MESSAGE) }
}

function readConstants (raw: Fields, path: string): Fields | undefined {
  const value = present(raw, 'constants')
  if (value === undefined) return undefined
  const at = `${path}.constants`
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const names = Object.keys(value)
  if (names.length > MAX_CONSTANTS) reject(`${at} must hold at most ${String(MAX_CONSTANTS)} names`)
  return Object.fromEntries(names.map((name) => {
    checkDotted(name, `${at}.${name}`)
    const held = present(value, name)
    if (typeof held !== 'boolean' && !(typeof held === 'number' && Number.isFinite(held)) && typeof held !== 'string') reject(`${at}.${name} must be a string, a number or a boolean, got ${describeValue(held)}`)
    if (typeof held === 'string') optionalText(value, at, name, MAX_MESSAGE)
    return [name, held]
  }))
}

function readAnnounce (raw: Fields, path: string): Fields | undefined {
  const value = present(raw, 'announce')
  if (value === undefined) return undefined
  const at = `${path}.announce`
  if (isRecord(value) && present(value, 'list') !== undefined) {
    const list = requiredText(objectWith(value, at, ['list']), at, 'list', 64)
    checkDotted(list, `${at}.list`)
    return { list }
  }
  const announce = objectWith(value, at, ['event', 'asks', 'rdns'])
  const event = requiredText(announce, at, 'event', 64)
  const asks = requiredText(announce, at, 'asks', 64)
  const rdns = requiredText(announce, at, 'rdns', 253)
  checkWord(event, `${at}.event`)
  checkWord(asks, `${at}.asks`)
  if (!RDNS.test(rdns)) reject(`${at}.rdns must be a reversed domain name such as app.orivon, got ${describeValue(rdns)}`)
  return { event, asks, rdns }
}

/** Refuses two members of a door that cannot both be on one object: the same name, or `object` beside `object.encrypt`. */
function checkMembers (names: readonly string[], at: string): void {
  for (const [index, name] of names.entries()) {
    if (names.indexOf(name) !== index || names.some((other) => other.startsWith(`${name}.`))) reject(`${at} has two members that cannot both be there: ${describeValue(name)}`)
  }
}

function readPageDoor (value: unknown, path: string): Fields {
  const door = objectWith(value, path, ['name', 'title', 'methods', 'constants', 'events', 'failure', 'announce', 'asks', 'accountless', 'codes', 'declined', 'absent'])
  const { accountless } = door
  if (accountless !== undefined && accountless !== true) reject(`${path}.accountless must be true when it is there`)
  const name = requiredText(door, path, 'name', 129)
  checkDotted(name, `${path}.name`)
  const methods = stringList(door, path, 'methods', checkDotted, true, MAX_METHODS) ?? []
  const constants = readConstants(door, path)
  const events = stringList(door, path, 'events', checkWord, false, MAX_EVENTS)
  checkMembers([...methods, ...Object.keys(constants ?? {}), ...(events === undefined ? [] : LISTENER_MEMBERS)], path)
  const failure = present(door, 'failure')
  if (failure !== 'throws' && failure !== 'json-rpc') reject(`${path}.failure must be "throws" or "json-rpc", got ${describeValue(failure)}`)
  return compact({
    name,
    title: requiredText(door, path, 'title', MAX_TITLE),
    methods,
    constants,
    events,
    failure,
    announce: readAnnounce(door, path),
    asks: stringList(door, path, 'asks', checkWord, true, MAX_ASKS),
    ...(accountless === undefined ? {} : { accountless }),
    codes: stringList(door, path, 'codes', checkStandardCode, false, MAX_DOOR_CODES),
    declined: readError(door, path, 'declined'),
    absent: readError(door, path, 'absent')
  })
}

export function readPageDoors (raw: Fields, path: string): readonly Fields[] | undefined {
  const doors = arrayOf(raw, path, 'page', MAX_DOORS)?.map((value, index) => readPageDoor(value, `${path}.page[${String(index)}]`))
  const names = (doors ?? []).map((door) => door['name'])
  if (new Set(names).size !== names.length) reject(`${path}.page takes the same name twice`)
  return doors
}

function wholeNumber (raw: Fields, path: string, key: string, max: number): number {
  const value = present(raw, key)
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) reject(`${path}.${key} must be a whole number from 0 to ${String(max)}, got ${describeValue(value)}`)
  return value
}

function readCoinAsset (value: unknown, path: string): Fields {
  const asset = objectWith(value, path, ['code', 'asset', 'title', 'decimals', 'test', 'coinType'])
  const code = requiredText(asset, path, 'code')
  checkStandardCode(code, `${path}.code`)
  const symbol = requiredText(asset, path, 'asset', 65)
  if (!ASSET.test(symbol)) reject(`${path}.asset must be a symbol such as ABC or ABC@testnet, got ${describeValue(symbol)}`)
  const test = present(asset, 'test')
  if (test !== undefined && test !== true) reject(`${path}.test must be true when present, got ${describeValue(test)}`)
  return compact({
    code,
    asset: symbol,
    title: requiredText(asset, path, 'title', MAX_TITLE),
    decimals: wholeNumber(asset, path, 'decimals', MAX_DECIMALS),
    test,
    coinType: present(asset, 'coinType') === undefined ? undefined : wholeNumber(asset, path, 'coinType', Number.MAX_SAFE_INTEGER)
  })
}

export function readCoinAssets (raw: Fields, path: string): readonly Fields[] | undefined {
  const assets = arrayOf(raw, path, 'assets', MAX_ASSETS)?.map((value, index) => readCoinAsset(value, `${path}.assets[${String(index)}]`))
  const names = (assets ?? []).map((asset) => `${String(asset['code'])} ${String(asset['asset'])}`)
  if (new Set(names).size !== names.length) reject(`${path}.assets lists the same asset twice`)
  return assets
}

/** One way out: a coin of the declaration, and assets the declaration lists for it. */
function readSignedSend (value: unknown, path: string, codes: readonly unknown[], assets: readonly Fields[]): Fields {
  const send = objectWith(value, path, ['code', 'node', 'fn', 'takes', 'assets'])
  const code = requiredText(send, path, 'code')
  if (!codes.includes(code)) reject(`${path}.code must be one of the codes of the declaration, got ${describeValue(code)}`)
  const node = requiredText(send, path, 'node')
  checkStandardCode(node, `${path}.node`)
  const fn = requiredText(send, path, 'fn', 64)
  if (!FUNCTION.test(fn)) reject(`${path}.fn must be the name of a function, got ${describeValue(fn)}`)
  const takes = present(send, 'takes')
  if (!TAKES.includes(takes)) reject(`${path}.takes must be "bytes", "hex" or "0x-hex", got ${describeValue(takes)}`)
  const listed = stringList(send, path, 'assets', (asset, at) => {
    if (!assets.some((each) => each['code'] === code && each['asset'] === asset)) reject(`${at} must be an asset the declaration lists for ${code}, got ${describeValue(asset)}`)
  }, false, MAX_ASSETS)
  return compact({ code, node, fn, takes, assets: listed })
}

/** Where the signed transactions of the coins `codes` go; `assets` is what `readCoinAssets` read. Each payment has one way at most, so the browser never chooses between two. */
export function readSignedSends (raw: Fields, path: string, codes: readonly unknown[], assets: readonly Fields[]): readonly Fields[] | undefined {
  const sends = arrayOf(raw, path, 'sends', MAX_SENDS)?.map((value, index) => readSignedSend(value, `${path}.sends[${String(index)}]`, codes, assets))
  const ways = (sends ?? []).flatMap((send) => ((send['assets'] ?? [undefined]) as readonly unknown[]).map((asset) => `${String(send['code'])} ${asset === undefined ? '' : String(asset)}`))
  if (new Set(ways).size !== ways.length) reject(`${path}.sends has two ways for the same payment`)
  return sends
}
