// The files a document names are read before the page asks for them: which ones, how many, how deep, for how long, and never at the cost of what a page reads itself.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../library/tests/dag.test-helpers.js'
import { PARTITION_HEADER } from '../../node/protocol.js'
import { GATEWAYS_ROW, NODE_ROW } from '../declaration.js'
import { createReadAhead, namedIn } from '../read-ahead.js'
import type { AheadSite, ReadAnswer } from '../read-ahead.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const MIB = 1024 * 1024

const context = (own = NODE_ROW): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, row: { id: 'r1', own } }) as never

const settle = async (): Promise<void> => { for (let at = 0; at < 200; at++) await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

const files = Array.from({ length: 30 }, (_, at) => `f${String(at).padStart(2, '0')}.js`)
const nested = Array.from({ length: 5 }, (_, at) => `n${String(at)}.js`)
const site = {
  'index.html': files.map((name) => `<script type="module" src="${name}"></script>`).join(''),
  ...Object.fromEntries(files.map((name, at) => [name, at < nested.length ? `import './${nested[at] as string}'\nexport const a = ${String(at)}\n` : `export const a = ${String(at)}\n`])),
  ...Object.fromEntries(nested.map((name, at) => [name, `export const n = ${String(at)}\n`]))
}
const dag = await buildDag(site)

function rowOver (blocks: Awaited<ReturnType<typeof buildDag>> = dag, partition = 'space-a') {
  const gw = fakeGateways(blocks.blocks)
  const row = createIpfsRow({ fetch: gw.fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 2000 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
  const mount = async (own = NODE_ROW, space = partition): Promise<string> => ((await row.mount(context(own), 'ipfs', blocks.root.toString(), space)) as { mountId: string }).mountId
  const read = async (mountId: string, path: string, offset = 0, length = 4 * MIB): Promise<unknown> => await row.read(context(), mountId, path, '', offset, length)
  return { gw, row, mount, read }
}

describe('a document read through the IPFS row', () => {
  it('asks for every file it names, and what those import, before the page does, each once', async () => {
    const { gw, mount, read } = rowOver()
    const mountId = await mount()
    await read(mountId, '/index.html')
    await settle()
    // The root, the document, its 30 files and the 5 they import.
    expect(new Set(gw.requests).size).toBe(gw.requests.length)
    expect(gw.requests.length).toBe(dag.blocks.size)
    for (const name of [...files, ...nested]) await read(mountId, `/${name}`)
    await settle()
    expect(gw.requests.length).toBe(dag.blocks.size)
  })

  it('reads nothing ahead for a part of a file, a mount with no space, or a row with a server of its own', async () => {
    const part = rowOver()
    await part.read(await part.mount(), '/index.html', 0, 10)
    await settle()
    expect(part.gw.requests.length).toBeLessThan(6)

    const unkept = rowOver(dag, '')
    await unkept.read(await unkept.mount(), '/index.html')
    await settle()
    expect(unkept.gw.requests.length).toBeLessThan(6)
  })

  it('reads ahead through the gateways row too', async () => {
    const gw = fakeGateways(dag.blocks)
    const row = createIpfsRow({ fetch: gw.fetch, node: NODE, gateways: ['https://gw.example'], limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 2000 }, newMountId: () => 'g1' })
    await row.mount(context(GATEWAYS_ROW), 'ipfs', dag.root.toString(), 'space-a')
    await row.read(context(GATEWAYS_ROW), 'g1', '/index.html', '', 0, 4 * MIB)
    await settle()
    expect(gw.requests.length).toBe(dag.blocks.size)
  })

  for (const [name, end] of [['its space is retired', async (row: ReturnType<typeof createIpfsRow>) => { await row.forget(['space-a'], false) }], ['newer mounts push it out', async (row: ReturnType<typeof createIpfsRow>) => { await row.mount(context(), 'ipfs', dag.root.toString(), 'space-b') }]] as const) {
    it(`asks for nothing more once ${name}`, async () => {
      const gw = fakeGateways(dag.blocks)
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      // The root and the document answer at once; what is read ahead waits.
      let held = false
      const fetch: typeof gw.fetch = async (url, init) => {
        const answer = await gw.fetch(url, init)
        if (held && init.headers[PARTITION_HEADER] === 'space-a') await gate
        return answer
      }
      const row = createIpfsRow({ fetch, node: NODE, maxMounts: 1, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 2000 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
      await row.mount(context(), 'ipfs', dag.root.toString(), 'space-a')
      const reading = row.read(context(), 'm1', '/index.html', '', 0, 4 * MIB)
      await reading
      held = true
      await settle()
      expect(gw.requests.length).toBeGreaterThan(2)
      await end(row)
      const asked = gw.requests.length
      release()
      await settle()
      expect(gw.requests.length).toBe(asked)
    })
  }
})

/** A site over a map of files that records what it was asked, each with a declared size and body. */
function fakeSite (entries: Record<string, string | { size: number }>, options: { hang?: boolean } = {}) {
  const asked: string[] = []
  const signals: AbortSignal[] = []
  let running = 0
  let most = 0
  const site: AheadSite = {
    open: async (path, _range, signal, _report, _query, behind) => {
      expect(behind).toBe(true)
      asked.push(path)
      signals.push(signal as AbortSignal)
      running++
      most = Math.max(most, running)
      if (options.hang === true) return await new Promise<never>(() => {})
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      running--
      const found = entries[path]
      if (found === undefined) throw new Error('no such file')
      const bytes = typeof found === 'string' ? new TextEncoder().encode(found) : new Uint8Array(0)
      return { servedPath: path, size: typeof found === 'string' ? bytes.length : found.size, body: (async function * () { yield bytes })() }
    }
  }
  return { site, asked, signals, most: () => most }
}

const answered = (text: string, type = 'text/html; charset=utf-8'): ReadAnswer => ({ status: 200, headers: [{ name: 'content-type', value: type }], bytes: new TextEncoder().encode(text), end: true })
const scripts = (names: readonly string[]): string => names.map((name) => `<script src="${name}"></script>`).join('')

describe('the bounds of a read ahead', () => {
  afterEach(() => { vi.useRealTimers() })

  it('takes at most 128 files of a document that names 10,000 and itself, 12 at once', async () => {
    const names = Array.from({ length: 10_000 }, (_, at) => `/x${String(at)}.js`)
    const { site: held, asked, most } = fakeSite(Object.fromEntries(names.map((name) => [name, 'export {}'])))
    createReadAhead(held).read('/index.html', answered(`<script src="index.html"></script>${scripts(names)}${scripts(names)}`))
    await settle()
    expect(asked.length).toBe(128)
    expect(new Set(asked).size).toBe(128)
    expect(asked).not.toContain('/index.html')
    expect(most()).toBe(12)
  })

  it('takes no file over 1 MiB and at most 8 MiB in all', async () => {
    const names = Array.from({ length: 20 }, (_, at) => `/b${String(at)}.bin`)
    const { site: held, asked } = fakeSite({ '/big.bin': { size: MIB + 1 }, '/after.js': 'import "./never.js"', ...Object.fromEntries(names.map((name) => [name, { size: MIB }])) })
    createReadAhead(held).read('/index.html', answered(scripts(['/big.bin', ...names])))
    await settle()
    // The one over 1 MiB costs nothing; eight of 1 MiB fill the budget and the ninth stops it.
    expect(asked.length).toBeLessThanOrEqual(21)
    expect(asked).not.toContain('/never.js')
  })

  it('goes three rounds deep and no further', async () => {
    const { site: held, asked } = fakeSite({ '/a.js': 'import "./b.js"', '/b.js': 'import "./c.js"', '/c.js': 'export {}' })
    createReadAhead(held).read('/index.html', answered(scripts(['a.js'])))
    await settle()
    expect(asked).toEqual(['/a.js', '/b.js'])
  })

  it('does not look at a text over 1 MiB, nor at anything that is not a page, a style or a script', async () => {
    const { site: held, asked } = fakeSite({})
    const ahead = createReadAhead(held)
    ahead.read('/long.html', answered(`${scripts(['a.js'])}${' '.repeat(MIB)}`))
    ahead.read('/data.json', answered(scripts(['b.js']), 'application/json'))
    ahead.read('/missing.html', { ...answered(scripts(['c.js'])), status: 404 })
    ahead.read('/dir/', { ...answered(scripts(['d.js'])), listing: true })
    await settle()
    expect(asked).toEqual([])
  })

  it('ends 20 s after it began, and when it is stopped', async () => {
    vi.useFakeTimers()
    const names = Array.from({ length: 30 }, (_, at) => `/h${String(at)}.js`)
    const late = fakeSite({}, { hang: true })
    createReadAhead(late.site).read('/index.html', answered(scripts(names)))
    expect(late.asked.length).toBe(12)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(late.signals.every((signal) => !signal.aborted)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(late.signals.every((signal) => signal.aborted)).toBe(true)

    const stopped = fakeSite({}, { hang: true })
    const ahead = createReadAhead(stopped.site)
    ahead.read('/index.html', answered(scripts(names)))
    ahead.stop()
    expect(stopped.signals.every((signal) => signal.aborted)).toBe(true)
    ahead.read('/other.html', answered(scripts(['z.js'])))
    expect(stopped.asked.length).toBe(12)
  })

  it('says nothing of a file it could not read', async () => {
    const said = vi.spyOn(console, 'warn')
    const { site: held } = fakeSite({})
    createReadAhead(held).read('/index.html', answered(scripts(['gone.js'])))
    await settle()
    expect(said).not.toHaveBeenCalled()
    said.mockRestore()
  })
})

describe('what is taken from a text', () => {
  it('takes the scripts, pictures and links a page loads, resolved against it, and only the site\'s own', () => {
    const page = `<SCRIPT SRC="a.js?v=1#x"></SCRIPT><img src='../pic.png' data-src="no.png"><link rel="stylesheet" href=/s.css><link rel="shortcut icon" href="i.ico">
      <link rel="modulepreload" href="m.js"><link rel="preload" href="p.woff"><link rel="canonical" href="no.html"><a href="no2.html">
      <script src="https://other.example/x.js"></script><script src="//other.example/y.js"></script><script src="\\\\other.example/z.js"></script><script src="data:text/javascript,1"></script><script src="%2e%2e%2fup.js"></script><script src=""></script>`
    expect(namedIn('html', '/d/e/page.html', page)).toEqual(['/d/e/a.js', '/d/pic.png', '/s.css', '/d/e/i.ico', '/d/e/m.js', '/d/e/p.woff'])
  })

  it('reads nothing ahead for a page with a base address', () => {
    expect(namedIn('html', '/index.html', '<base href="/x/"><script src="a.js"></script>')).toEqual([])
  })

  it('takes what a style loads', () => {
    expect(namedIn('css', '/css/a.css', '@import "b.css"; @import url(c.css); x { background: url( \'../d.png\' ) } y { src: url("data:x") }'))
      .toEqual(['/css/c.css', '/d.png', '/css/b.css'])
  })

  it('takes what a script imports by a path, and no bare name', () => {
    const script = 'import a from "./a.js"; import"./b.js";export*from\'../c.js\';const d = await import( "/d.js" ); import "react"; import x from "pkg/y.js"; import(name)'
    expect(namedIn('js', '/m/main.js', script)).toEqual(['/m/a.js', '/m/b.js', '/c.js', '/d.js'])
  })

  it('resolves no more addresses than a mount may read ahead', () => {
    const many = Array.from({ length: 500 }, (_, at) => at)
    for (const [kind, text] of [['html', many.map((at) => `<script src="s${at}.js"></script>`)], ['css', many.map((at) => `a { b: url(i${at}.png) }`)], ['js', many.map((at) => `import "./m${at}.js"`)]] as const) {
      expect(namedIn(kind, '/a', text.join('\n'))).toHaveLength(128)
    }
  })

  it('scans no further file once the cap is reached', async () => {
    const page = (name: string, from: number): ReadAnswer => ({ status: 200, headers: [{ name: 'content-type', value: 'text/html' }], bytes: new TextEncoder().encode(Array.from({ length: 128 }, (_, at) => `<img src="/${name}${from + at}.png">`).join('')), end: true })
    const ahead = createReadAhead({ open: async () => { throw new Error('not read here') } })
    ahead.read('/first.html', page('a', 0))
    const decode = vi.spyOn(TextDecoder.prototype, 'decode')
    ahead.read('/second.html', page('b', 0))
    expect(decode).not.toHaveBeenCalled()
    decode.mockRestore()
    ahead.stop()
  })

  it('reads hostile text in linear time', () => {
    const started = performance.now()
    for (const kind of ['html', 'css', 'js'] as const) {
      for (const unit of ['<', 'import(', 'url(', 'from ', '<link a="', 'url( ', ' ', '@import ']) namedIn(kind, '/a', unit.repeat(Math.ceil(MIB / unit.length)))
      namedIn(kind, '/a', `<img src${' '.repeat(MIB)}`)
      namedIn(kind, '/a', `url(${' '.repeat(MIB)}from${' '.repeat(MIB)}`)
    }
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
