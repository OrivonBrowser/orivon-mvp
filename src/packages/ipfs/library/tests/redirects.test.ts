// The cases of the Web Redirects File specification (specs.ipfs.tech) and of its reference parser.
import { describe, expect, it } from 'vitest'
import { GatewayPool } from '../../../../protocols/gateways/gateways.js'
import { BlockSource } from '../blockstore.js'
import { DEFAULT_LIMITS } from '../limits.js'
import { MAX_REDIRECTS_BYTES, matchRedirect, parseRedirects, redirectLocation } from '../redirects.js'
import { openPath } from '../unixfs.js'
import type { MountMemory } from '../unixfs.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import type { Dag } from './dag.test-helpers.js'

const signal = new AbortController().signal
const parse = (text: string): ReturnType<typeof parseRedirects> => parseRedirects(new TextEncoder().encode(text))

/** The specification's `examples` site. */
const EXAMPLES = `/redirect-one /one.html
/301-redirect-one /one.html 301
/302-redirect-two /two.html 302
/200-index /index.html 200
/posts/:year/:month/:day/:title /articles/:year/:month/:day/:title 301
/splat/* /redirected-splat/:splat 301
/not-found/* /404.html 404
/gone/* /410.html 410
/unavail/* /451.html 451
/* /index.html 200
`

describe('parseRedirects', () => {
  it('reads the specification’s example file, 301 being the default', () => {
    const rules = parse(EXAMPLES)
    expect(rules).toHaveLength(10)
    expect(rules[0]).toEqual({ from: '/redirect-one', to: '/one.html', status: 301 })
  })

  it('ignores comments, blank lines and surrounding whitespace, with \\n or \\r\\n and no last newline', () => {
    expect(parse('# Redirect home\r\n\r\n \t/home   /index.html\t301 \r\n  # more\n/a /b')).toEqual([
      { from: '/home', to: '/index.html', status: 301 }, { from: '/a', to: '/b', status: 301 }
    ])
  })

  it.each([
    ['/home', "missing 'to'"],
    ['/a /b 301 extra', 'from to'],
    ['a /b', "begin with '/'"],
    ['/a/*/b /c', 'end with its asterisk'],
    ['/a/**  /c', 'at most one'],
    ['/:a/:a /c', 'twice'],
    ['/home / 301!', 'forced'],
    ['/home / 42', 'not supported'],
    ['/home / 418', 'not supported'],
    ['/home / abc', 'not supported'],
    ['/a b', "'to' must be"],
    ['/a ftp://example.com/', "'to' must be"],
    ['/a javascript:alert(1)', "'to' must be"]
  ])('refuses %j', (line, why) => {
    expect(() => parse(`/ok /fine\n${line}\n`)).toThrow(why)
    expect(() => parse(`/ok /fine\n${line}\n`)).toThrow('line 2')
  })

  it('accepts a full address as `to`, and a name used twice there', () => {
    expect(parse('/a https://example.net/:x/:x\n/b ipns://example.eth/ 302\n')).toHaveLength(2)
  })

  it('refuses a file over 64 KiB', () => {
    const line = '/from /to 301\n'
    expect(() => parse(line.repeat(Math.ceil((MAX_REDIRECTS_BYTES + 1) / line.length)))).toThrow('larger than')
    expect(parse(`${line.repeat(100)}`)).toHaveLength(100)
  })
})

describe('matchRedirect', () => {
  const rules = parse(EXAMPLES)

  it('takes the first rule that matches, filling placeholders and the splat', () => {
    expect(matchRedirect(rules, '/redirect-one')).toEqual({ to: '/one.html', status: 301 })
    expect(matchRedirect(rules, '/posts/2022/06/15/hello-world')).toEqual({ to: '/articles/2022/06/15/hello-world', status: 301 })
    expect(matchRedirect(rules, '/splat/2022/06/x y')).toEqual({ to: '/redirected-splat/2022/06/x%20y', status: 301 })
    expect(matchRedirect(rules, '/anything/at/all')).toEqual({ to: '/index.html', status: 200 })
  })

  it('needs something after the slash for a splat, and one segment for each placeholder', () => {
    const only = parse('/posts/* /a/:splat\n/u/:id /b/:id')
    expect(matchRedirect(only, '/posts')).toBeUndefined()
    expect(matchRedirect(only, '/u/1/2')).toBeUndefined()
    expect(matchRedirect(only, '/elsewhere')).toBeUndefined()
  })

  it('never reads a value as a placeholder, nor lets one name eat part of a longer one', () => {
    expect(matchRedirect(parse('/:a/:ab /x/:ab/:a'), '/:ab/two')).toEqual({ to: '/x/two/%3Aab', status: 301 })
  })
})

describe('redirectLocation', () => {
  it('keeps a path on this origin, however the value filled into it begins', () => {
    for (const to of ['//evil.example/x', '/\\evil.example', '/..//evil.example', '/%2e%2e//evil.example']) {
      expect(redirectLocation(to), to).toMatch(/^\/[^/\\]/)
    }
  })

  it('keeps a full address as the rule wrote it', () => {
    expect(redirectLocation('https://example.net/target3/a')).toBe('https://example.net/target3/a')
  })
})

const RULES_SITE = {
  _redirects: EXAMPLES.replace('/* /index.html 200\n', '/to-dir /articles 200\n/elsewhere https://example.net/x 200\n/nowhere /missing.html 200\n/* /index.html 200\n'),
  'index.html': 'index',
  'one.html': 'one',
  '404.html': 'not found page',
  '410.html': 'gone page',
  '451.html': 'legal page',
  'articles/index.html': 'articles'
}

function sourceOf (dag: Dag): BlockSource {
  return new BlockSource(fakeGateways(dag.blocks).fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
}

async function open (dag: Dag, path: string, memory: MountMemory = {}, range?: { start: number, end: number }) {
  const file = await openPath(sourceOf(dag), dag.root, path, range, signal, () => {}, memory)
  const parts: Uint8Array[] = []
  for await (const chunk of file.body) parts.push(chunk)
  return { ...file, text: Buffer.concat(parts).toString() }
}

describe('openPath with _redirects', () => {
  it('serves a file that exists as it is, never through a catch-all', async () => {
    const dag = await buildDag(RULES_SITE)
    expect(await open(dag, '/one.html')).toMatchObject({ text: 'one', servedPath: '/one.html' })
    expect((await open(dag, '/_redirects')).text).toContain('/redirect-one')
  })

  it('rewrites a missing path with 200, and says the address stays', async () => {
    const dag = await buildDag(RULES_SITE)
    const file = await open(dag, '/swap/pool')
    expect(file).toMatchObject({ text: 'index', servedPath: '/index.html', rewritten: true })
    expect(file.status).toBeUndefined()
    expect(await open(dag, '/to-dir')).toMatchObject({ text: 'articles', rewritten: true })
    expect((await open(dag, '/swap', {}, { start: 1, end: 2 })).text).toBe('nd')
  })

  it.each([
    ['/not-found/a', 404, 'not found page'],
    ['/gone/a', 410, 'gone page'],
    ['/unavail/a', 451, 'legal page']
  ])('answers %s with %d and the page its rule names', async (path, status, text) => {
    expect(await open(await buildDag(RULES_SITE), path)).toMatchObject({ status, text, rewritten: true })
  })

  it('answers a redirect with its status and location, and no body', async () => {
    const dag = await buildDag(RULES_SITE)
    expect(await open(dag, '/302-redirect-two')).toMatchObject({ status: 302, location: '/two.html', text: '' })
    expect(await open(dag, '/posts/1/2/3/four')).toMatchObject({ status: 301, location: '/articles/1/2/3/four' })
  })

  it('is not found when the rewrite names a path the site does not have, and a 500 when it names another origin', async () => {
    const dag = await buildDag(RULES_SITE)
    await expect(open(dag, '/nowhere')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(open(dag, '/elsewhere')).rejects.toThrow('_redirects: a 200 rule must name a path of this site')
  })

  it('reads the file once for a mount, and remembers that a site has none', async () => {
    const dag = await buildDag(RULES_SITE)
    const memory: MountMemory = {}
    await open(dag, '/a', memory)
    expect(memory.rules).toHaveLength(13)
    const bare = await buildDag({ 'index.html': 'x' })
    const none: MountMemory = {}
    await expect(open(bare, '/a', none)).rejects.toMatchObject({ failure: 'not-found' })
    expect(none.rules).toBeNull()
  })

  it.each([
    ['a line that does not read', '/a /b 999\n', 'line 1: status 999 is not supported'],
    ['a file too large', `/from /to 301\n`.repeat(5000), 'larger than 65536 bytes']
  ])('refuses %s with its reason, for a missing path only', async (_name, content, why) => {
    const dag = await buildDag({ _redirects: content, 'index.html': 'x' })
    await expect(open(dag, '/missing')).rejects.toMatchObject({ name: 'ResolutionError', message: expect.stringContaining(why) as unknown })
    expect((await open(dag, '/index.html')).text).toBe('x')
  })

  it('refuses a _redirects that is a folder', async () => {
    const dag = await buildDag({ '_redirects/a': 'x' })
    await expect(open(dag, '/missing')).rejects.toThrow('it is not a file')
  })
})

describe('what a catch-all never answers', () => {
  it('leaves a missing manifest or declared tree of Orivon\u2019s not found', async () => {
    const dag = await buildDag(RULES_SITE)
    for (const path of ['/.well-known/orivon.json', '/.well-known/orivon-ddoc.json']) {
      await expect(open(dag, path), path).rejects.toMatchObject({ failure: 'not-found' })
    }
    expect((await open(dag, '/.well-known/other')).text).toBe('index')
  })

  it('refuses a destination a rule grows past its bound', async () => {
    const dag = await buildDag({ _redirects: `/* /${':splat'.repeat(5000)} 301\n`, 'index.html': 'x' })
    await expect(open(dag, `/${'a'.repeat(2000)}`)).rejects.toThrow('too long')
  })
})
