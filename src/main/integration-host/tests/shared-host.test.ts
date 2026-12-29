// Hosts as Workers of a shared page (shared-host.ts and shared-host-handler.ts), with the page injected.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { DEATH_WINDOW_MS, PAGE_ANSWER_TIMEOUT_MS, WORKER_UP_TIMEOUT_MS, createSharedHosts } from '../shared-host.js'
import type { SharedMemberSpec, SharedPageHandle } from '../shared-host.js'
import { SHARED_CSP } from '../shared-host-handler.js'
import { SHARED_HOST_ORIGIN, SHARED_TEXT_LIMIT } from '../shared-wire.js'
import type { PageSays, SharedStart } from '../shared-wire.js'
import type { AppRequestHandler } from '../../../loader/serve/serve.js'
import type { OpenedHost } from '../host-process.js'

interface FakePage extends SharedPageHandle {
  readonly group: string
  readonly answer: AppRequestHandler
  readonly started: SharedStart[]
  readonly ended: number[]
  closed: boolean
  /** The page is stuck: it answers none of main's words. */
  stuck: boolean
  die: (code: number) => void
  say: (says: PageSays) => void
}

function setup () {
  const pages: FakePage[] = []
  const lines: string[] = []
  let time = 0
  let keys = 0
  let release: (() => void) | undefined
  let held: Promise<void> | undefined
  const hosts = createSharedHosts({
    openPage: async (group, answer) => {
      let gone: (code: number) => void = () => {}
      let says: (message: PageSays) => void = () => {}
      const page: FakePage = {
        group,
        answer,
        pid: 100 + pages.length,
        started: [],
        ended: [],
        closed: false,
        stuck: false,
        start: (start) => {
          page.started.push(start)
          if (!page.stuck) says({ kind: 'started', id: start.id })
        },
        end: (id) => {
          page.ended.push(id)
          if (!page.stuck) says({ kind: 'ended', id })
        },
        close: () => { page.closed = true },
        onGone: (listener) => { gone = listener },
        onSays: (listener) => { says = listener },
        die: (code) => { gone(code) },
        say: (message) => { says(message) }
      }
      pages.push(page)
      await held
      return page
    },
    bootstrap: async () => '// bootstrap',
    carried: () => false,
    randomKey: () => `key${String(++keys)}`,
    now: () => time,
    write: (_level, line) => { lines.push(line) }
  })
  return {
    hosts,
    pages,
    lines,
    later: (ms: number) => { time += ms },
    holdPages: () => { held = new Promise<void>((resolve) => { release = resolve }) },
    releasePages: () => { release?.() }
  }
}

const spec = (name: string, site = 'a', over: Partial<SharedMemberSpec> = {}): SharedMemberSpec => ({
  principal: `integration:https://${site}.example#${name}` as Principal,
  origin: `https://${site}.example`,
  declarationId: name,
  bundleHash: 'sha256:x',
  type: 'name-resolution',
  kind: 'installed',
  script: '/host.js',
  provides: {},
  files: async () => async (request) => new Response(`${name} ${request.url}`, { headers: { 'content-type': 'text/javascript' } }),
  hide: (text) => text,
  ...over
})

const get = async (page: FakePage, path: string): Promise<Response> => await page.answer(new Request(`${SHARED_HOST_ORIGIN}${path}`))

/** Opens one and gives it its channel, with the codes it was ended with. */
async function running (made: ReturnType<typeof setup>, member: SharedMemberSpec) {
  const host = await made.hosts.open(member)
  const codes: number[] = []
  host.onGone((code) => { codes.push(code) })
  host.deliverPort('port')
  return { host, codes }
}

afterEach(() => { vi.useRealTimers() })

describe('who is in a page', () => {
  it('makes one page for a group opened twice at once', async () => {
    const made = setup()
    made.holdPages()
    const both = Promise.all([made.hosts.open(spec('one')), made.hosts.open(spec('two'))])
    made.releasePages()
    const [one, two] = await both
    expect(made.pages).toHaveLength(1)
    expect(one.pid).toBe(two.pid)
  })

  it('never puts two groups in one page', async () => {
    const made = setup()
    const one = await made.hosts.open(spec('one'))
    const other = await made.hosts.open(spec('one', 'b'))
    const payment = await made.hosts.open(spec('pay', 'a', { type: 'crypto' }))
    expect(new Set([one.pid, other.pid, payment.pid]).size).toBe(3)
  })

  it('starts nothing for a member stopped while the page opens, and closes the page it was alone in', async () => {
    const made = setup()
    made.holdPages()
    const opening = made.hosts.open(spec('one'))
    made.releasePages()
    const host = await opening
    host.close()
    host.deliverPort('port')
    await Promise.resolve()
    expect(made.pages[0]).toMatchObject({ started: [], closed: true })
  })

  it('ends one Worker for one member, and closes the page with the last', async () => {
    const made = setup()
    const one = await running(made, spec('one'))
    const two = await running(made, spec('two'))
    const [page] = made.pages
    one.host.close()
    await Promise.resolve()
    expect([page?.ended, page?.closed, one.codes, two.codes]).toEqual([[page?.started[0]?.id], false, [0], []])
    two.host.close()
    await Promise.resolve()
    expect(page?.closed).toBe(true)
    await made.hosts.open(spec('one'))
    expect(made.pages).toHaveLength(2)
  })
})

describe('when a member is up', () => {
  const heardOf = (host: OpenedHost): unknown[] => {
    const heard: unknown[] = []
    void host.up?.then((up) => { heard.push(up) })
    return heard
  }

  it('is when its Worker says its script has run, not when the page has made it', async () => {
    const made = setup()
    const { host } = await running(made, spec('one'))
    const heard = heardOf(host)
    await Promise.resolve()
    expect([made.pages[0]?.started.length, heard]).toEqual([1, []])
    made.pages[0]?.say({ kind: 'up', id: made.pages[0].started[0]!.id })
    await Promise.resolve()
    expect(heard).toEqual([{ ok: true }])
  })

  it('is never, with the reason and before its end is told, for a Worker that failed, a page that died and a member that was closed', async () => {
    const made = setup()
    const order: string[] = []
    const ends = async (name: string, end: (id: number, host: OpenedHost) => void): Promise<void> => {
      const { host } = await running(made, spec(name, name))
      void host.up?.then((up) => { order.push(`${name} ${up.ok ? 'up' : up.reason}`) })
      host.onGone(() => { order.push(`${name} gone`) })
      end(made.pages.at(-1)!.started[0]!.id, host)
      await new Promise<void>((resolve) => { setImmediate(resolve) })
    }
    await ends('failed', (id) => { made.pages.at(-1)?.say({ kind: 'failed', reason: 'no script', id }) })
    await ends('died', () => { made.pages.at(-1)?.die(9) })
    await ends('closed', (_id, host) => { host.close() })
    expect(order).toEqual([
      'failed its Worker failed: no script', 'failed gone',
      'died its process ended (exit 9)', 'died gone',
      'closed it was ended before its script had run', 'closed gone'
    ])
  })

  it('may take longer than the browser itself stands still on a slow computer', () => {
    expect(WORKER_UP_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000)
    expect(PAGE_ANSWER_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000)
  })
})

describe('a member that fails', () => {
  it('ends alone when its Worker says it failed', async () => {
    const made = setup()
    const one = await running(made, spec('one'))
    const two = await running(made, spec('two'))
    made.pages[0]?.say({ kind: 'failed', reason: 'no script', id: made.pages[0].started[0]!.id })
    await Promise.resolve()
    expect([one.codes, two.codes]).toEqual([[1], []])
  })

  it('ends alone when its Worker never comes up', async () => {
    vi.useFakeTimers()
    const made = setup()
    const one = await running(made, spec('one'))
    const two = await running(made, spec('two'))
    made.pages[0]?.say({ kind: 'up', id: made.pages[0].started[1]!.id })
    await vi.advanceTimersByTimeAsync(WORKER_UP_TIMEOUT_MS)
    expect([one.codes, two.codes]).toEqual([[1], []])
  })

  it('writes its warnings under its own name with what a private session hides left out, and no other member\'s', async () => {
    const made = setup()
    await running(made, spec('one', 'a', { hide: (text) => text.replace('secret', '***') }))
    made.pages[0]?.say({ kind: 'console', level: 'warn', message: 'a secret', id: made.pages[0].started[0]!.id })
    made.pages[0]?.say({ kind: 'console', level: 'warn', message: 'nobody', id: 999 })
    expect(made.lines).toEqual(['[orivon][integration-host one] a ***'])
  })

  it('leaves no half of a hidden address, wherever a cut falls: at the length that is written, or where the page cut it', async () => {
    const made = setup()
    const site = 'https://secret-site.example'
    await running(made, spec('one', 'a', { hide: (text) => text.replaceAll(site, 'a site') }))
    const id = made.pages[0]!.started[0]!.id
    made.pages[0]?.say({ kind: 'console', level: 'warn', message: `${'x'.repeat(485)} ${site} said no`, id })
    const cut = `${`${site} `.repeat(80)}`.slice(0, SHARED_TEXT_LIMIT)
    made.pages[0]?.say({ kind: 'console', level: 'warn', message: cut, id })
    made.pages[0]?.say({ kind: 'failed', reason: `${'y'.repeat(470)} ${site}`, id })
    expect(made.lines).toHaveLength(3)
    for (const line of made.lines) {
      expect(line).not.toContain('secret')
      expect(line.length).toBeLessThan(560)
    }
  })
})

describe('a page that no longer answers', () => {
  it('is ended whole when it does not say a Worker ended, so nothing goes on running that was told to stop', async () => {
    vi.useFakeTimers()
    const made = setup()
    const one = await running(made, spec('one'))
    const two = await running(made, spec('two'))
    for (const start of made.pages[0]!.started) made.pages[0]?.say({ kind: 'up', id: start.id })
    made.pages[0]!.stuck = true
    one.host.close()
    await vi.advanceTimersByTimeAsync(PAGE_ANSWER_TIMEOUT_MS)
    expect([one.codes, two.codes, made.pages[0]?.closed]).toEqual([[0], [1], true])
  })

  it('is not taken for a fault of the Worker it was asked to start', async () => {
    vi.useFakeTimers()
    const made = setup()
    await running(made, spec('one'))
    made.pages[0]?.say({ kind: 'up', id: made.pages[0].started[0]!.id })
    made.pages[0]!.stuck = true
    await running(made, spec('two'))
    await vi.advanceTimersByTimeAsync(PAGE_ANSWER_TIMEOUT_MS)
    expect(made.pages[0]?.closed).toBe(true)
    expect(made.lines.join(' ')).not.toContain('never came up')
  })

  it('is left alone while it answers, however many Workers come and go', async () => {
    vi.useFakeTimers()
    const made = setup()
    await running(made, spec('one'))
    made.pages[0]?.say({ kind: 'up', id: made.pages[0].started[0]!.id })
    for (let turn = 0; turn < 3; turn++) (await running(made, spec('two'))).host.close()
    await vi.advanceTimersByTimeAsync(PAGE_ANSWER_TIMEOUT_MS * 3)
    expect(made.pages).toHaveLength(1)
    expect(made.pages[0]?.closed).toBe(false)
  })
})

describe('a process that dies', () => {
  it('ends every member with its exit code', async () => {
    const made = setup()
    const one = await running(made, spec('one'))
    const two = await running(made, spec('two'))
    made.pages[0]?.die(133)
    await Promise.resolve()
    expect([one.codes, two.codes]).toEqual([[133], [133]])
    expect(made.pages[0]?.closed).toBe(true)
  })

  it('sets the members apart after two deaths within the window, and not before', async () => {
    const made = setup()
    const pids = async () => [(await made.hosts.open(spec('one'))).pid, (await made.hosts.open(spec('two'))).pid]
    const first = await pids()
    expect(first[0]).toBe(first[1])
    made.pages.at(-1)?.die(1)
    made.later(DEATH_WINDOW_MS + 1)
    const second = await pids()
    expect(second[0]).toBe(second[1])
    made.pages.at(-1)?.die(1)
    made.later(1_000)
    const third = await pids()
    expect(third[0]).toBe(third[1])
    made.pages.at(-1)?.die(1)
    const after = await pids()
    expect(after[0]).not.toBe(after[1])
    expect(made.lines.filter((line) => line.includes('died twice'))).toHaveLength(1)
  })
})

describe('what a page of Workers is served', () => {
  it('is the blank document and the bootstrap, each under the policy of the page', async () => {
    const made = setup()
    await made.hosts.open(spec('one'))
    for (const path of ['/', '/worker.js']) {
      const response = await get(made.pages[0]!, path)
      expect([response.status, response.headers.get('content-security-policy')]).toEqual([200, SHARED_CSP])
    }
  })

  it('is each member\'s own files under its own key, from its own origin, and gone when it leaves', async () => {
    const made = setup()
    const one = await running(made, spec('one'))
    await running(made, spec('two'))
    const page = made.pages[0]!
    const [first, second] = page.started.map((start) => start.script)
    expect([first, second]).toEqual(['/m/key1/host.js', '/m/key2/host.js'])
    expect(await (await get(page, first!)).text()).toBe('one https://a.example/host.js')
    expect(await (await get(page, '/m/key2//evil.example/x.js')).text()).toBe('two https://a.example//evil.example/x.js')
    one.host.close()
    expect((await get(page, first!)).status).toBe(404)
  })

  it.each(['/m/', '/m/key1', '/m/nokey/host.js', '/host.js', '/m/key1/../../host.js', '/?a=1'])('is nothing at %s', async (path) => {
    const made = setup()
    await made.hosts.open(spec('one'))
    expect((await get(made.pages[0]!, path)).status).toBe(404)
  })

  it('is nothing for another origin', async () => {
    const made = setup()
    await made.hosts.open(spec('one'))
    expect((await made.pages[0]!.answer(new Request('https://a.example/worker.js'))).status).toBe(404)
  })

  it('hands a member\'s own handler the headers of the request, and answers nothing to a service worker\'s', async () => {
    const made = setup()
    const heard: Array<string | null> = []
    await running(made, spec('one', 'a', { files: async () => async (request) => { heard.push(request.headers.get('x-probe')); return new Response('ok') } }))
    const path = made.pages[0]!.started[0]!.script
    await made.pages[0]?.answer(new Request(`${SHARED_HOST_ORIGIN}${path}`, { headers: { 'x-probe': 'seen' } }))
    expect(heard).toEqual(['seen'])
    const refused = await made.pages[0]?.answer(new Request(`${SHARED_HOST_ORIGIN}${path}`, { headers: { 'service-worker': 'script' } }))
    expect([refused?.status, heard.length]).toEqual([404, 1])
  })
})
