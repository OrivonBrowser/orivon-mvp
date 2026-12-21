// Bundled against the shim by ./e2e-node-events-util-url.test.ts into the fixture app's page script: the parts of `url` and
// `querystring` a program counts on besides `new URL`. `URLPattern`, `fileURLToPath` and `pathToFileURL` (the page's paths
// are POSIX, with `{ windows: true }` for the other form), the legacy `parse`, `format`, `resolve` and `resolveObject`,
// `domainToASCII` and `domainToUnicode`, `urlToHttpOptions` and `querystring.unescapeBuffer`. Run under Node 24 itself this
// file gives the same answers to every case but the ones marked Orivon's below, so the expected values in the spec are Node's
// own.

import * as url from 'url'
import * as querystring from 'querystring'
import { Buffer } from 'buffer'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** The members of `url` the cases call that its type declarations leave out. */
interface UrlFunctions {
  URLPattern: new (input?: unknown, base?: unknown) => {
    hasRegExpGroups: boolean
    protocol: string
    hostname: string
    pathname: string
    test: (input: unknown, base?: string) => boolean
    exec: (input: unknown, base?: string) => null | {
      inputs: unknown[]
      pathname: { input: string, groups: Record<string, string | undefined> }
      hostname: { input: string, groups: Record<string, string | undefined> }
    }
  }
  fileURLToPathBuffer: (path: string | URL, options?: { windows?: boolean }) => Buffer
  Url: new () => object
  resolveObject: (from: string, to: string) => { href: string }
}

const { URLPattern, fileURLToPathBuffer, Url, resolveObject } = url as unknown as UrlFunctions
const { unescapeBuffer } = querystring as unknown as { unescapeBuffer: (text: string, decodeSpaces?: boolean) => Buffer }

export interface UrlResults {
  /** `URLPattern`: a pattern of parts, one of a string and a base, `test`, `exec` and its groups, wildcards, and that a bad pattern throws a `TypeError`. */
  readonly pattern?: Outcome<{
    fromParts: { test: boolean, nothing: boolean, notMatching: boolean, groups: Record<string, string | undefined>, input: string, inputs: number }
    fromString: { pathname: string, hostname: string, protocol: string, test: boolean, exec: Record<string, string | undefined> | null }
    wildcard: { match: boolean, noMatch: boolean, optional: boolean, optionalGroups: Record<string, string | undefined>, regexpGroups: boolean, plainGroups: boolean }
    withBase: { pathname: string, hostname: string, matches: boolean }
    sameAsGlobal: boolean
    badPattern: string
  }>
  /** `fileURLToPath` and `pathToFileURL` for POSIX paths and, with `windows: true`, for drive paths, and what each refuses. */
  readonly fileUrls?: Outcome<{
    toPath: { string: string, url: string, escaped: string, bytes: string, localhost: string, trailing: string }
    toUrl: { href: string, escaped: string, folder: string, windows: string, isUrl: boolean, windowsUnc: string }
    windows: { path: string, uncPath: string }
    refused: { scheme: Failure, host: Failure, encodedSlash: Failure, notAUrl: Failure, notAPath: Failure }
  }>
  /** The legacy `url.parse`, `format`, `resolve` and `resolveObject`: the fields of a parsed address, and what the others make. */
  readonly legacy?: Outcome<{
    parsed: Record<string, unknown>
    isUrl: boolean
    queryObject: { query: Record<string, unknown>, prototype: string, search: string | null }
    slashesDenoteHost: { host: string | null, pathname: string | null }
    relative: { pathname: string | null, host: string | null, href: string }
    formatted: { fromObject: string, fromUrl: string, fromParsed: string, noAuth: string }
    resolved: string[]
    resolvedObject: string
    refused: { parseNumber: Failure, formatNumber: Failure, resolveNumber: Failure }
  }>
  /** `domainToASCII` and `domainToUnicode`, and `urlToHttpOptions` of an address with credentials, a query, a port and an IPv6 host. */
  readonly domains?: Outcome<{
    toAscii: string[]
    toUnicode: string[]
    refusedDomain: string
    refusedLabel: string
    httpOptions: Record<string, unknown>
    ipv6: { hostname: unknown, port: unknown, path: unknown }
    portIsNumber: boolean
  }>
  /** `querystring.unescapeBuffer` of escapes, a broken escape, `+` and a multi-byte sequence, with and without `decodeSpaces`. */
  readonly querystring?: Outcome<{ unescaped: string, withSpaces: string, plusKept: string, isBuffer: boolean, broken: string, multibyte: string, empty: number, unescape: string }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

function pattern (): NonNullable<UrlResults['pattern']> {
  const parts = new URLPattern({ pathname: '/books/:id' })
  const found = parts.exec({ pathname: '/books/123' })
  const fromString = new URLPattern('https://example.com/users/:name')
  const exec = fromString.exec('https://example.com/users/ann')
  const wildcard = new URLPattern({ pathname: '/files/*.png' })
  const optional = new URLPattern({ pathname: '/posts/:year/:month?' })
  const optionalFound = optional.exec({ pathname: '/posts/2024' })
  const withBase = new URLPattern('/users/:name', 'https://example.com')
  return {
    fromParts: {
      test: parts.test({ pathname: '/books/123' }),
      nothing: parts.exec({ pathname: '/shelves/1' }) === null,
      notMatching: parts.test('https://example.com/books/'),
      groups: { ...found?.pathname.groups },
      input: String(found?.pathname.input),
      inputs: found?.inputs.length ?? -1
    },
    fromString: {
      pathname: fromString.pathname,
      hostname: fromString.hostname,
      protocol: fromString.protocol,
      test: fromString.test('https://example.com/users/ann'),
      exec: exec === null ? null : { ...exec.pathname.groups }
    },
    wildcard: {
      match: wildcard.test({ pathname: '/files/logo.png' }),
      noMatch: wildcard.test({ pathname: '/files/logo.gif' }),
      optional: optional.test({ pathname: '/posts/2024/05' }),
      optionalGroups: { ...optionalFound?.pathname.groups },
      regexpGroups: new URLPattern({ pathname: '/:id(\\d+)' }).hasRegExpGroups,
      plainGroups: parts.hasRegExpGroups
    },
    withBase: { pathname: withBase.pathname, hostname: withBase.hostname, matches: withBase.test('https://example.com/users/bo') },
    sameAsGlobal: (globalThis as unknown as { URLPattern: unknown }).URLPattern === URLPattern,
    // The class is Node's; the message and `code` of a bad pattern are the engine's in a page (Node's code is `ERR_INVALID_URL_PATTERN`), so only the class is asked.
    badPattern: thrownBy(() => new URLPattern({ port: '99999' })).name
  }
}

function fileUrls (): NonNullable<UrlResults['fileUrls']> {
  return {
    toPath: {
      string: url.fileURLToPath('file:///home/user/notes.txt'),
      url: url.fileURLToPath(new URL('file:///var/log/app.log')),
      escaped: url.fileURLToPath('file:///home/user/a%20b%23c.txt'),
      bytes: hex(fileURLToPathBuffer('file:///x/%FF')),
      localhost: url.fileURLToPath('file://localhost/etc/hosts'),
      trailing: url.fileURLToPath('file:///folder/')
    },
    toUrl: {
      href: url.pathToFileURL('/home/user/notes.txt').href,
      escaped: url.pathToFileURL('/tmp/a b#c?d%e.txt').href,
      folder: url.pathToFileURL('/folder/').href,
      windows: url.pathToFileURL('C:\\Users\\you\\notes.txt', { windows: true }).href,
      isUrl: url.pathToFileURL('/x') instanceof URL,
      windowsUnc: url.pathToFileURL('\\\\server\\share\\file.txt', { windows: true }).href
    },
    windows: {
      path: url.fileURLToPath('file:///C:/Users/you/notes.txt', { windows: true }),
      uncPath: url.fileURLToPath('file://server/share/file.txt', { windows: true })
    },
    refused: {
      scheme: thrownBy(() => url.fileURLToPath('https://example.com/x')),
      host: thrownBy(() => url.fileURLToPath('file://remote-host/x', { windows: false })),
      encodedSlash: thrownBy(() => url.fileURLToPath('file:///a%2Fb')),
      notAUrl: thrownBy(() => url.fileURLToPath('not a url')),
      notAPath: thrownBy(() => url.pathToFileURL(5 as unknown as string))
    }
  }
}

function legacy (): NonNullable<UrlResults['legacy']> {
  const address = 'https://user:pass@sub.example.com:8080/p/a/t/h?query=string#hash'
  const parsed = url.parse(address)
  const withQuery = url.parse('/path?a=1&b=2&a=3', true)
  const denoted = url.parse('//example.com/some/path', false, true)
  const relative = url.parse('../up/there?x=1')
  return {
    parsed: { ...parsed },
    isUrl: parsed instanceof Url,
    queryObject: { query: { ...(withQuery.query as object) }, prototype: String(Object.getPrototypeOf(withQuery.query)), search: withQuery.search },
    slashesDenoteHost: { host: denoted.host, pathname: denoted.pathname },
    relative: { pathname: relative.pathname, host: relative.host, href: relative.href },
    formatted: {
      fromObject: url.format({ protocol: 'https', hostname: 'example.com', pathname: '/some path', query: { a: 1, b: ['x', 'y'] } }),
      fromUrl: url.format(new URL('https://a:b@example.com/p?q=1#frag'), { fragment: false, auth: false }),
      fromParsed: url.format(parsed),
      noAuth: url.format({ protocol: 'http:', host: 'example.com:81', search: '?x=1', hash: '#top' })
    },
    resolved: [
      url.resolve('/one/two/three/four', '../'),
      url.resolve('/one/two/three/four', 'five'),
      url.resolve('http://example.com/one', '/two'),
      url.resolve('http://example.com/a/b', '../c?d#e'),
      url.resolve('http://example.com/a/b', '//other.org/x'),
      url.resolve('http://example.com/a/b', 'mailto:me@example.com')
    ],
    resolvedObject: String(resolveObject('http://example.com/a/b', '../c').href),
    refused: {
      parseNumber: thrownBy(() => url.parse(5 as unknown as string)),
      formatNumber: thrownBy(() => url.format(5 as unknown as string)),
      resolveNumber: thrownBy(() => url.resolve(5 as unknown as string, 'x'))
    }
  }
}

function domains (): NonNullable<UrlResults['domains']> {
  const options = url.urlToHttpOptions(new URL('https://a:b@\u6e2c\u8a66/p?abc#frag')) as unknown as Record<string, unknown>
  const ipv6 = url.urlToHttpOptions(new URL('http://[::1]:8080/x?y=1')) as unknown as Record<string, unknown>
  return {
    toAscii: ['espa\u00f1ol.com', '\u4e2d\u6587.com', 'EXAMPLE.COM', 'xn--espaol-zwa.com'].map((domain) => url.domainToASCII(domain)),
    toUnicode: ['xn--espaol-zwa.com', 'xn--fiq228c.com', 'EXAMPLE.COM', 'plain.org'].map((domain) => url.domainToUnicode(domain)),
    refusedDomain: url.domainToASCII('xn--i\u00f1valid.com'),
    refusedLabel: url.domainToUnicode('xn--i\u00f1valid.com'),
    httpOptions: { ...options },
    ipv6: { hostname: ipv6.hostname, port: ipv6.port, path: ipv6.path },
    portIsNumber: typeof ipv6.port === 'number'
  }
}

function queryStrings (): NonNullable<UrlResults['querystring']> {
  const escaped = unescapeBuffer('%41%42%43+d%e2%82%ac')
  return {
    unescaped: escaped.toString('utf8'),
    withSpaces: unescapeBuffer('a+b%20c', true).toString('utf8'),
    plusKept: unescapeBuffer('a+b%20c').toString('utf8'),
    isBuffer: Buffer.isBuffer(escaped),
    // An escape that is not two hexadecimal digits is left as written.
    broken: unescapeBuffer('%zz%4%').toString('utf8'),
    multibyte: hex(unescapeBuffer('%ff%00%80')),
    empty: unescapeBuffer('').length,
    unescape: querystring.unescape('%41%zz+%e2%82%ac')
  }
}

async function run (): Promise<UrlResults> {
  return {
    pattern: await attempt(pattern),
    fileUrls: await attempt(fileUrls),
    legacy: await attempt(legacy),
    domains: await attempt(domains),
    querystring: await attempt(queryStrings)
  }
}

;(globalThis as unknown as { urlE2e: { run: () => Promise<UrlResults> } }).urlE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
