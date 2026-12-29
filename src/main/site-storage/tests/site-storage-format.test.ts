import { describe, expect, it } from 'vitest'
import {
  CODEC_FORMAT, COOKIES_PATH, INDEX_PATH, LOCAL_STORAGE_PATH, MAX_COOKIES, MAX_DATABASES, MAX_PAGE_FILE_BYTES, MAX_SMALL_FILE_BYTES, MAX_STORES,
  STORAGE_FORMAT, hasKeyAtPath, isIndexedDbKey, isStoragePath, isStorageOrigin, pagePath, parseCookies, parseLocalStorage, parsePage, parseStorageIndex, storedCookieFor
} from '../site-storage-format.js'

const ORIGIN = 'https://abc.ipfs.orivon'
const HOST = 'abc.ipfs.orivon'

const store = (extra: object = {}): object => ({ name: 's', keyPath: 'id', autoIncrement: false, indexes: [], records: 2, pages: 1, ...extra })
const database = (extra: object = {}): object => ({ name: 'd', version: 3, stores: [store()], ...extra })
const index = (extra: object = {}): string => JSON.stringify({ format: STORAGE_FORMAT, codec: CODEC_FORMAT, origin: ORIGIN, cookies: 0, localStorageItems: 0, databases: [database()], ...extra })
const cookie = (extra: object = {}): object => ({ name: 'a', value: 'b', path: '/', secure: true, httpOnly: false, sameSite: 'lax', expirationDate: 2_000_000_000, ...extra })

describe('storage paths', () => {
  it('accepts the four shapes of a copy and nothing else', () => {
    for (const path of [INDEX_PATH, COOKIES_PATH, LOCAL_STORAGE_PATH, pagePath(0, 12, 345)]) expect(isStoragePath(path)).toBe(true)
    for (const path of ['storage/../x.json', '/storage/cookies.json', 'storage/indexeddb/01/0/0.json', 'storage/indexeddb/0/0/0.json.exe', 'storage/indexeddb/0/0/-1.json', 'storage/indexeddb/a/0/0.json', 'storage/indexeddb/0/0.json', 'files/a.json', 'storage\\cookies.json']) expect(isStoragePath(path), path).toBe(false)
  })
})

describe('isStorageOrigin', () => {
  it('accepts a canonical http or https origin only', () => {
    expect(isStorageOrigin('http://127.0.0.1:4000')).toBe(true)
    expect(isStorageOrigin(ORIGIN)).toBe(true)
    for (const origin of ['https://abc.ipfs.orivon/', 'https://ABC.example', 'ftp://x.example', 'null', '', 'https://x.example/path']) expect(isStorageOrigin(origin), origin).toBe(false)
  })
})

describe('parseStorageIndex', () => {
  it('reads an index and ignores a member it does not know', () => {
    const parsed = parseStorageIndex(index({ later: { anything: true } }))
    expect(parsed).toMatchObject({ ok: true, value: { origin: ORIGIN, databases: [{ name: 'd', version: 3, stores: [{ name: 's', records: 2, pages: 1 }] }] } })
  })

  it('refuses an unknown format and an unknown codec, by name', () => {
    expect(parseStorageIndex(index({ format: 'orivon-storage/2' }))).toEqual({ ok: false, error: expect.stringContaining('orivon-storage/2') })
    expect(parseStorageIndex(index({ codec: 'orivon-structured/2' }))).toEqual({ ok: false, error: expect.stringContaining('orivon-structured/2') })
    expect(parseStorageIndex(index({ format: undefined })).ok).toBe(false)
  })

  it('refuses malformed JSON, a non-object and an oversize file', () => {
    expect(parseStorageIndex('{').ok).toBe(false)
    expect(parseStorageIndex('[]').ok).toBe(false)
    expect(parseStorageIndex(' '.repeat(MAX_SMALL_FILE_BYTES + 1)).ok).toBe(false)
  })

  it('refuses an origin that is not canonical', () => {
    expect(parseStorageIndex(index({ origin: 'https://abc.ipfs.orivon/x' })).ok).toBe(false)
  })

  it('caps the databases and the stores', () => {
    expect(parseStorageIndex(index({ databases: Array.from({ length: MAX_DATABASES + 1 }, (_, at) => database({ name: `d${String(at)}` })) })).ok).toBe(false)
    const crowded = Array.from({ length: 4 }, (_, at) => database({ name: `d${String(at)}`, stores: Array.from({ length: MAX_STORES / 4 + 1 }, (__, n) => store({ name: `s${String(n)}` })) }))
    expect(parseStorageIndex(index({ databases: crowded })).ok).toBe(false)
  })

  it('refuses a copy that IndexedDB would refuse only after the old storage is gone', () => {
    for (const bad of [
      database({ stores: [store(), store()] }),
      database({ stores: [store({ keyPath: 'a b' })] }),
      database({ stores: [store({ keyPath: ['a', ''] })] }),
      database({ stores: [store({ keyPath: ['a', 'b'], autoIncrement: true })] }),
      database({ stores: [store({ keyPath: '', autoIncrement: true })] }),
      database({ stores: [store({ indexes: [{ name: 'i', keyPath: ['a', 'b'], unique: false, multiEntry: true }] })] }),
      database({ stores: [store({ indexes: [{ name: 'i', keyPath: null, unique: false, multiEntry: false }] })] }),
      database({ version: 0 }),
      database({ version: 1.5 }),
      database({ stores: [store({ pages: 129 })] })
    ]) expect(parseStorageIndex(index({ databases: [bad] })).ok, JSON.stringify(bad)).toBe(false)
    expect(parseStorageIndex(index({ databases: [database({ stores: [store({ keyPath: ['a.b', '$c'], indexes: [{ name: 'i', keyPath: 'x.y', unique: true, multiEntry: true }] }), store({ name: 'plain', keyPath: null, autoIncrement: true })] })] })).ok).toBe(true)
  })
})

describe('parseCookies', () => {
  it('accepts a host-only cookie and one whose domain is the host', () => {
    const parsed = parseCookies(JSON.stringify([cookie(), cookie({ name: 'wide', domain: `.${HOST}` })]), HOST)
    expect(parsed).toMatchObject({ ok: true, value: [{ name: 'a' }, { name: 'wide', domain: HOST }] })
  })

  it('refuses a domain that is not the host, a path that does not start with a slash, and a cookie with no expiry', () => {
    for (const bad of [cookie({ domain: '.example.com' }), cookie({ domain: `sub.${HOST}` }), cookie({ domain: 'ipfs.orivon' }), cookie({ path: 'x' }), cookie({ path: '' }), cookie({ expirationDate: undefined }), cookie({ sameSite: 'wild' }), cookie({ secure: 'yes' }), 'a=b', null]) {
      expect(parseCookies(JSON.stringify([bad]), HOST).ok, JSON.stringify(bad)).toBe(false)
    }
  })

  it('refuses malformed JSON, a non-list, too many cookies and an oversize file', () => {
    expect(parseCookies('[', HOST).ok).toBe(false)
    expect(parseCookies('{}', HOST).ok).toBe(false)
    expect(parseCookies(JSON.stringify(Array.from({ length: MAX_COOKIES + 1 }, (_, at) => cookie({ name: `c${String(at)}` }))), HOST).ok).toBe(false)
    expect(parseCookies(' '.repeat(MAX_SMALL_FILE_BYTES + 1), HOST).ok).toBe(false)
  })
})

describe('storedCookieFor', () => {
  const live = { name: 'n', value: 'v', path: '/', secure: false, httpOnly: true, sameSite: 'strict', expirationDate: 5 }
  it('keeps a host-only cookie and a cookie of exactly the host', () => {
    expect(storedCookieFor({ ...live, hostOnly: true, domain: HOST }, HOST)).toEqual({ name: 'n', value: 'v', path: '/', secure: false, httpOnly: true, sameSite: 'strict', expirationDate: 5 })
    expect(storedCookieFor({ ...live, hostOnly: false, domain: `.${HOST}` }, HOST)).toMatchObject({ domain: HOST })
  })
  it('leaves out a session cookie, a parent-domain cookie and a cookie with an unrooted path', () => {
    expect(storedCookieFor({ ...live, session: true, expirationDate: undefined, hostOnly: true }, HOST)).toBeUndefined()
    expect(storedCookieFor({ ...live, hostOnly: false, domain: '.ipfs.orivon' }, HOST)).toBeUndefined()
    expect(storedCookieFor({ ...live, hostOnly: true, path: 'x' }, HOST)).toBeUndefined()
  })
  it('leaves out a cookie of a subdomain, host-only or not, which the session\'s domain filter also returns', () => {
    expect(storedCookieFor({ ...live, hostOnly: true, domain: `sub.${HOST}` }, HOST)).toBeUndefined()
    expect(storedCookieFor({ ...live, hostOnly: false, domain: `.sub.${HOST}` }, HOST)).toBeUndefined()
  })
  it('reads back a host-only cookie of a copy, and refuses one of a subdomain', () => {
    expect(parseCookies(JSON.stringify([cookie()]), HOST)).toMatchObject({ ok: true, value: [{ name: 'a' }] })
    expect(parseCookies(JSON.stringify([cookie({ domain: `sub.${HOST}` })]), HOST).ok).toBe(false)
  })
})

describe('parseLocalStorage and parsePage', () => {
  it('reads pairs of strings and refuses anything else', () => {
    expect(parseLocalStorage('[["a","b"]]')).toEqual({ ok: true, value: [['a', 'b']] })
    for (const bad of ['[["a"]]', '[["a",1]]', '{}', '[', '[["a","b","c"]]']) expect(parseLocalStorage(bad).ok, bad).toBe(false)
  })

  it('reads a page of pairs and refuses a page that holds anything else, or that is too long', () => {
    expect(parsePage('{"pairs":[[1,{"a":2}]]}')).toEqual({ ok: true, value: [[1, { a: 2 }]] })
    for (const bad of ['{"pairs":[[1]]}', '{"pairs":{}}', '[]', '{', '{"pairs":[1]}', `{"pairs":[],"x":"${'a'.repeat(MAX_PAGE_FILE_BYTES)}"}`]) expect(parsePage(bad).ok, bad.slice(0, 40)).toBe(false)
  })
})

describe('isIndexedDbKey and hasKeyAtPath', () => {
  it('checks a key whose arrays are shared in time that does not double at each level, and refuses one too large to be a key', () => {
    const twice = (levels: number): unknown => { let key: unknown = ['a']; for (let at = 0; at < levels; at++) key = [key, key]; return key }
    expect(isIndexedDbKey(twice(10))).toBe(true)
    const started = performance.now()
    expect(isIndexedDbKey(twice(22))).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  }, 10_000)

  it('accepts the keys IndexedDB accepts and nothing else', () => {
    const cycle: unknown[] = []
    cycle.push(cycle)
    for (const key of [1, -0, Infinity, 'a', '', new Date(0), new ArrayBuffer(2), new Uint8Array(1), [], [1, ['a', new Date(5)]]]) expect(isIndexedDbKey(key), String(key)).toBe(true)
    for (const key of [NaN, true, null, undefined, {}, new Date(NaN), [true], [1, {}], cycle, new Array(2), 1n]) expect(isIndexedDbKey(key), String(key)).toBe(false)
  })
  it('finds a key at a path, a dotted path and each of several paths', () => {
    expect(hasKeyAtPath({ id: 1 }, 'id')).toBe(true)
    expect(hasKeyAtPath({ a: { b: 'x' } }, 'a.b')).toBe(true)
    expect(hasKeyAtPath({ a: 1, b: 2 }, ['a', 'b'])).toBe(true)
    expect(hasKeyAtPath('text', '')).toBe(true)
    expect(hasKeyAtPath([1, 2], 'length')).toBe(true)
    for (const [value, path] of [[{}, 'id'], [{ id: true }, 'id'], [{ a: 1 }, ['a', 'b']], [null, 'id'], [{ a: null }, 'a.b']] as const) expect(hasKeyAtPath(value, path), JSON.stringify(path)).toBe(false)
  })
})
