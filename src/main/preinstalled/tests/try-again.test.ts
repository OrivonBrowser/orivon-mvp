// The person's Try again on a name resolver that is not added: the same pre-install a start runs, for that one packet, after a fresh run of tries. Whatever its checks say stands.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InstallRunResult, InstallRunner } from '../../integrations/install-runner.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverDeclaration } from '../../integrations/tests/support.js'
import { createHolds } from '../holds.js'
import { resolverPacketsOf } from '../pending.js'
import { createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { createTryAgain } from '../try-again.js'
import { listedFrom } from './site-fixture.js'

const ORIGIN = 'https://app.example.com'
const rigs: Rig[] = []
const dirs: string[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function packet () {
  const made = createRig({ site: { integrations: [resolverDeclaration('names', ['.eth']), standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  return await listedFrom(made, ['names', 'trade'])
}

const INSTALLED: InstallRunResult = { outcome: 'installed', ids: [`${ORIGIN}#names`], bundleHash: undefined }
const REFUSED: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }

/** A profile whose record gave the packet up, the real pre-install over a runner that answers `answer`, and Try again over both. */
async function setup (answer: InstallRunResult, privateSession = false) {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-try-again-'))
  dirs.push(userData)
  createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-error')
  const listed = await packet()
  const packets = resolverPacketsOf([listed], userData, privateSession)
  const requests: unknown[] = []
  const runner: InstallRunner = { install: async (request) => { requests.push(request); return answer } }
  const ran: Array<readonly string[]> = []
  const ended = vi.fn(async () => {})
  const tryAgain = createTryAgain({
    packets,
    sites: [listed],
    run: async (sites) => {
      ran.push(sites.map((site) => site.site.address))
      return await createPreinstaller({ sites, record: createPreinstallRecord({ userData, log: () => {} }), privateSession, runnerFor: () => runner, log: () => {} }).run()
    },
    ended
  })
  return { userData, packets, requests, ran, ended, tryAgain }
}

describe('Try again on a name resolver that is not added', () => {
  it('gives the packet a fresh run of tries and runs the ordinary pre-install of that one packet, which adds it when its checks pass', async () => {
    const { userData, packets, requests, ran, ended, tryAgain } = await setup(INSTALLED)
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN), 'given up before').toBe(false)
    expect(await tryAgain(ORIGIN)).toBe('done')
    expect(ran).toHaveLength(1)
    expect(ran[0]).toHaveLength(1)
    expect(requests, 'the install is asked for the ids the build lists, from the packet\'s own address').toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['names', 'trade'] }])
    expect(createPreinstallRecord({ userData, log: () => {} }).added(ORIGIN)).toBe(true)
    expect(await packets.pending(), 'an added packet is no row').toEqual([])
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('leaves the packet not added when the install refuses it: the press is no shortcut, and the refusal is the record\'s', async () => {
    const { userData, packets, ended, tryAgain } = await setup(REFUSED)
    expect(await tryAgain(ORIGIN)).toBe('done')
    const record = createPreinstallRecord({ userData, log: () => {} })
    expect(record.added(ORIGIN)).toBe(false)
    expect(record.outcomeOf(ORIGIN)).toBe('refused-module-hash')
    expect(record.triesOf(ORIGIN), 'one counted try, from a fresh run').toBe(1)
    expect((await packets.pending()).map(({ state, reason }) => [state, reason])).toEqual([['refused', 'its install was refused: module-hash']])
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('runs one try at a packet at a time', async () => {
    const { tryAgain, ran } = await setup(INSTALLED)
    const [first, second] = await Promise.all([tryAgain(ORIGIN), tryAgain(ORIGIN)])
    expect([first, second].sort()).toEqual(['busy', 'done'])
    expect(ran).toHaveLength(1)
  })

  it('knows no origin that is not a packet the build lists, and no packet that was added', async () => {
    const { userData, tryAgain, ran } = await setup(INSTALLED)
    expect(await tryAgain('https://other.example')).toBe('unknown')
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.reopen(ORIGIN)
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
    expect(await tryAgain(ORIGIN)).toBe('unknown')
    expect(ran).toEqual([])
  })

  it('tries nothing in a private session, which adds nothing and writes nothing', async () => {
    const { userData, tryAgain, ran, ended } = await setup(INSTALLED, true)
    expect(await tryAgain(ORIGIN)).toBe('unknown')
    expect(ran).toEqual([])
    expect(ended).not.toHaveBeenCalled()
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN), 'the record is as it was').toBe(false)
  })

  it('tells the router and the page the try ended even when the pre-install itself failed', async () => {
    const { userData, packets } = await setup(INSTALLED)
    const ended = vi.fn(async () => {})
    const failing = createTryAgain({ packets, sites: [await packet()], run: async () => { throw new Error('the install broke') }, ended })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await failing(ORIGIN)).toBe('done')
    } finally {
      quiet.mockRestore()
    }
    expect(ended).toHaveBeenCalledTimes(1)
    expect(createPreinstallRecord({ userData, log: () => {} }).added(ORIGIN)).toBe(false)
  })
})

describe('Try again while a pass of the pre-install has the packet in hand', () => {
  /** A profile whose packet was refused once, the start pass's runner held at the install, and Try again over the same holds. */
  async function held () {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-try-again-held-'))
    dirs.push(userData)
    const first = createPreinstallRecord({ userData, log: () => {} })
    first.start(ORIGIN)
    first.finish(ORIGIN, 'refused-error', true)
    const listed = await packet()
    const holds = createHolds()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const installing: InstallRunner = { install: async () => { await gate; return INSTALLED } }
    const pass = createPreinstaller({ sites: [listed], record: createPreinstallRecord({ userData, log: () => {} }), privateSession: false, runnerFor: () => installing, log: () => {}, holds })
    const ran: Array<readonly string[]> = []
    const tryAgain = createTryAgain({
      packets: resolverPacketsOf([listed], userData, false),
      sites: [listed],
      run: async (sites) => { ran.push(sites.map((site) => site.site.address)); return await createPreinstaller({ sites, record: createPreinstallRecord({ userData, log: () => {} }), privateSession: false, runnerFor: () => ({ install: async () => INSTALLED }), log: () => {}, holds }).run() },
      ended: async () => {},
      holds
    })
    return { userData, holds, pass, release, ran, tryAgain }
  }

  it('is busy while a pass lists the packet, and spends no try: the press reopens and runs nothing', async () => {
    const { userData, holds, pass, release, ran, tryAgain } = await held()
    const running = pass.run()
    await vi.waitFor(() => { expect(holds.holds(ORIGIN)).toBe(true) })
    expect(await tryAgain(ORIGIN)).toBe('busy')
    expect(ran).toEqual([])
    const record = createPreinstallRecord({ userData, log: () => {} })
    expect(record.triesOf(ORIGIN), 'no try of the press is counted beside the pass\'s').toBe(1)
    release()
    await running
    expect(holds.holds(ORIGIN), 'the pass let it go').toBe(false)
    expect(createPreinstallRecord({ userData, log: () => {} }).added(ORIGIN), 'the pass added it').toBe(true)
  })

  it('takes the packet itself for as long as a press runs, and lets it go when it ends, so a second press finds it taken', async () => {
    const { userData, holds } = await held()
    let finish: () => void = () => {}
    const running = new Promise<void>((resolve) => { finish = resolve })
    const seen: boolean[] = []
    const press = createTryAgain({
      packets: resolverPacketsOf([await packet()], userData, false),
      sites: [await packet()],
      run: async () => { seen.push(holds.holds(ORIGIN)); await running; return [] },
      ended: async () => {},
      holds
    })
    const first = press(ORIGIN)
    await vi.waitFor(() => { expect(seen).toEqual([true]) })
    expect(await press(ORIGIN)).toBe('busy')
    finish()
    expect(await first).toBe('done')
    expect(holds.holds(ORIGIN)).toBe(false)
  })
})
