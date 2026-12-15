import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { InstallRunResult, InstallRunner } from '../../integrations/install-runner.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createHolds } from '../holds.js'
import { createPreinstallRecord } from '../record.js'
import { QUICK_REFUSAL_MS, createPreinstaller } from '../run.js'
import type { PreinstallDeps } from '../run.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const PROVIDER = 'https://provider.example.com'
const OTHER = 'https://other.example.com'
const installed: InstallRunResult = { outcome: 'installed', ids: [`${PROVIDER}#trade`], bundleHash: undefined }
const silent: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'provider-silent', words: 'This score provider did not answer.' }] }

/**
 * Two sites, the provider's first, whose runner answers each request of a site from its own list of answers (the last one repeats). `stepMs` is how far the pass's clock moves each time it is read:
 * a try takes `stepMs`.
 */
async function pass (answers: Readonly<Record<string, readonly InstallRunResult[]>>, stepMs: number, over: Partial<PreinstallDeps> = {}, retried = true) {
  setProblemNoter(() => 'note')
  const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  const asked: string[] = []
  const counts = new Map<string, number>()
  const runner: InstallRunner = {
    install: async (request) => {
      const origin = (request.hintedUrl ?? '').replace(/\/$/, '')
      asked.push(origin)
      const at = counts.get(origin) ?? 0
      counts.set(origin, at + 1)
      const mine = answers[origin] ?? [installed]
      return mine[Math.min(at, mine.length - 1)] ?? installed
    }
  }
  const lines: string[] = []
  let clock = 0
  const record = createPreinstallRecord({ userData: undefined, log: () => {} })
  const preinstaller = createPreinstaller({
    sites: [await listedFrom(made, ['trade'], { address: 'provider.example.com' }), await listedFrom(made, ['trade'], { address: 'other.example.com' })],
    record,
    privateSession: false,
    runnerFor: () => runner,
    log: (line) => { lines.push(line) },
    now: () => { clock += stepMs; return clock },
    ...(retried ? { retriedInPass: async () => [PROVIDER] } : {}),
    ...over
  })
  return { preinstaller, asked, lines, record }
}

describe('a site refused at once for a passing reason is tried once more in the same pass', () => {
  it('adds a provider that was refused at once and answers the second time, after every other site of the pass is in', async () => {
    const { preinstaller, asked, lines, record } = await pass({ [PROVIDER]: [silent, installed] }, 100)
    expect(await preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'installed' }, { origin: OTHER, outcome: 'installed' }])
    expect(asked).toEqual([PROVIDER, OTHER, PROVIDER])
    expect(record.outcomeOf(PROVIDER)).toBe('installed')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('provider.example.com 100 ms (refused-provider-silent), other.example.com 100 ms (installed), provider.example.com 100 ms (installed)')
  })

  it('leaves one that keeps refusing to the rounds, as written down by the second try, with no third try in the pass', async () => {
    const { preinstaller, asked, record } = await pass({ [PROVIDER]: [silent] }, 100)
    expect(await preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'refused-provider-silent' }, { origin: OTHER, outcome: 'installed' }])
    expect(asked).toEqual([PROVIDER, OTHER, PROVIDER])
    // Neither try counted, so the site has all its tries left and the background round tries it again.
    expect(record.triesOf(PROVIDER)).toBe(0)
    expect(record.outcomeOf(PROVIDER)).toBe('refused-provider-silent')
    expect(await preinstaller.again()).toEqual([{ origin: PROVIDER, outcome: 'refused-provider-silent' }])
    expect(asked).toEqual([PROVIDER, OTHER, PROVIDER, PROVIDER])
  })

  it('does not try again one whose refusal took as long as a source that hangs does', async () => {
    const { preinstaller, asked } = await pass({ [PROVIDER]: [silent, installed] }, QUICK_REFUSAL_MS + 500)
    expect(await preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'refused-provider-silent' }, { origin: OTHER, outcome: 'installed' }])
    expect(asked).toEqual([PROVIDER, OTHER])
  })

  it('does not try again a site the pass was not told to, nor one refused for what the site carries', async () => {
    const quiet = await pass({ [PROVIDER]: [silent, installed] }, 100, { retriedInPass: async () => [OTHER] })
    await quiet.preinstaller.run()
    expect(quiet.asked).toEqual([PROVIDER, OTHER])

    const wrong: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'contract-code', words: 'Not the code.' }] }
    const wrongOnes = await pass({ [PROVIDER]: [wrong, installed] }, 100)
    expect(await wrongOnes.preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'refused-contract-code' }, { origin: OTHER, outcome: 'installed' }])
    expect(wrongOnes.asked).toEqual([PROVIDER, OTHER])
  })

  it('makes no second try in a pass that was given no sites to try again, and a round is itself the second try', async () => {
    const round = await pass({ [PROVIDER]: [silent] }, 100, {}, false)
    await round.preinstaller.run()
    expect(round.asked).toEqual([PROVIDER, OTHER])
    await round.preinstaller.again()
    expect(round.asked).toEqual([PROVIDER, OTHER, PROVIDER])
  })

  it('goes on with the outcomes it has when the sites to try again cannot be read, and says so', async () => {
    const { preinstaller, asked, lines } = await pass({ [PROVIDER]: [silent, installed] }, 100, { retriedInPass: async () => { throw new Error('no files') } })
    expect(await preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'refused-provider-silent' }, { origin: OTHER, outcome: 'installed' }])
    expect(asked).toEqual([PROVIDER, OTHER])
    expect(lines.some((line) => line.includes('no files'))).toBe(true)
  })

  it('makes no second try once the browser is quitting, and none in a private window', async () => {
    // The browser begins to quit while the provider's first try is under way.
    let quitting = false
    const first = await pass({ [PROVIDER]: [silent, installed] }, 100, { quit: { whileTrying: () => { quitting = true; return () => undefined }, quit: () => { quitting = true }, quitting: () => quitting } })
    await first.preinstaller.run()
    expect(first.asked).toEqual([PROVIDER])
    expect(first.record.outcomeOf(PROVIDER)).not.toBe('installed')

    const priv = await pass({ [PROVIDER]: [silent, installed] }, 100, { privateSession: true })
    expect(await priv.preinstaller.run()).toEqual([])
    expect(priv.asked).toEqual([])
  })
})

describe('a site is held for one try of it', () => {
  it('lets a site go when its try ends, and takes it again for the try made once more', async () => {
    const trying = createHolds()
    const { preinstaller, asked } = await pass({ [PROVIDER]: [silent, installed] }, 100, { trying })
    expect(await preinstaller.run()).toEqual([{ origin: PROVIDER, outcome: 'installed' }, { origin: OTHER, outcome: 'installed' }])
    expect(asked).toEqual([PROVIDER, OTHER, PROVIDER])
    expect([PROVIDER, OTHER].filter((origin) => trying.holds(origin)), 'nothing is held once the pass ends').toEqual([])
    expect(trying.taken(PROVIDER), 'two tries of the provider').toBe(2)
    expect(trying.taken(OTHER), 'one of the other').toBe(1)
  })

  it('holds only the site being tried while its install runs', async () => {
    const trying = createHolds()
    const heldAt: string[] = []
    setProblemNoter(() => 'note')
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const runner: InstallRunner = {
      install: async (request) => {
        heldAt.push(`${request.hintedUrl ?? ''}: ${[PROVIDER, OTHER].filter((origin) => trying.holds(origin)).join(',')}`)
        return installed
      }
    }
    const preinstaller = createPreinstaller({
      sites: [await listedFrom(made, ['trade'], { address: 'provider.example.com' }), await listedFrom(made, ['trade'], { address: 'other.example.com' })],
      record: createPreinstallRecord({ userData: undefined, log: () => {} }),
      privateSession: false,
      runnerFor: () => runner,
      trying
    })
    await preinstaller.run()
    expect(heldAt).toEqual([`${PROVIDER}/: ${PROVIDER}`, `${OTHER}/: ${OTHER}`])
  })
})
