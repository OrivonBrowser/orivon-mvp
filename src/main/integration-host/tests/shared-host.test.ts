// Hosts as Workers of a shared page (shared-host.ts and shared-host-handler.ts), with the page injected.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { DEATH_WINDOW_MS, WORKER_UP_TIMEOUT_MS, createSharedHosts } from '../shared-host.js'
import type { SharedMemberSpec, SharedPageHandle } from '../shared-host.js'
import { SHARED_CSP } from '../shared-host-handler.js'
import { SHARED_HOST_ORIGIN } from '../shared-wire.js'
import type { PageSays, SharedStart } from '../shared-wire.js'
import type { AppRequestHandler } from '../../../loader/serve/serve.js'

interface FakePage extends SharedPageHandle {
  readonly group: string
  readonly answer: AppRequestHandler
  readonly started: SharedStart[]
  readonly ended: number[]
  closed: boolean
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
        start: (start) => { page.started.push(start) },
        end: (id) => { page.ended.push(id) },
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
})
