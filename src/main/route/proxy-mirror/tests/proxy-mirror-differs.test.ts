// What the log says when a candidate config does not answer as Chromium's own session does: one line for each check that differed, with the
// answers of both sessions for every address asked, the settings' kind, which candidate it was and whether a second check followed. It names a
// proxy by its kind and never by its address, and it does not say the same thing again while the difference stands. Driven on a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerWords } from '../mirror-check.js'
import { BRIDGE, MANUAL, setup } from './proxy-mirror-bridge.test-helpers.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const differs = (lines: readonly string[]): string[] => lines.filter((line) => line.startsWith('[route] check differs'))

describe('a check that finds a difference', () => {
  it('says the answers of both sessions for each address, the mode, the source, the candidate, and that a second check follows', async () => {
    const { mirror, world, lines } = setup(MANUAL, { source: 'windows' })
    world.checkDiffers = true
    await mirror.start()
    expect(differs(lines)[0]).toBe('[route] check differs (windows, manual, composed script, first check, a second follows): https://example.com/: system DIRECT, check PROXY (differs); http://example.com/: system DIRECT, check PROXY (differs)')
    mirror.stop()
  })

  it('says the second check, made after a fresh read, as a line of its own', async () => {
    const { mirror, world, lines } = setup(MANUAL, { source: 'windows' })
    world.checkDiffers = true
    await mirror.start()
    expect(world.reads).toBe(2)
    expect(differs(lines)[1]).toBe('[route] check differs (windows, manual, composed script, second check, after a fresh read): https://example.com/: system DIRECT, check PROXY (differs); http://example.com/: system DIRECT, check PROXY (differs)')
    mirror.stop()
  })

  it('goes through the same log as the name-script line, before the line that says the bridge carries the setting', async () => {
    const { mirror, world, lines } = setup(MANUAL)
    world.checkDiffers = true
    await mirror.start()
    const at = (text: string): number => lines.findIndex((line) => line.includes(text))
    expect(at('check differs')).toBeGreaterThanOrEqual(0)
    expect(at('check differs')).toBeLessThan(at('system proxy: carried by the bridge (gnome, manual, disagrees)'))
    expect(lines.join('\n')).toContain('[route] name script: bridge, check differs')
    mirror.stop()
  })

  it('names a proxy by its kind, an address made from an exception by its number, and no address at all', async () => {
    const { mirror, world, lines } = setup({ kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['*.corp.test'] }, { answer: 'PROXY intranet-proxy.test:3128' })
    world.checkDiffers = true
    await mirror.start()
    const text = differs(lines).join('\n')
    expect(text).toContain('exception address 1: system PROXY, check PROXY (the addresses differ)')
    for (const address of ['intranet-proxy.test', 'nobody.test', 'corp.test', '3128']) expect(text).not.toContain(address)
    mirror.stop()
  })

  it('says nothing for a check that agrees', async () => {
    const { mirror, lines } = setup(MANUAL, { answer: 'PROXY proxy.test:3128' })
    await mirror.start()
    expect(differs(lines)).toEqual([])
    mirror.stop()
  })

  it('does not say the same thing again at the next pass while the difference stands, and says it again after the check agreed in between', async () => {
    const { mirror, world, lines } = setup(MANUAL)
    world.checkDiffers = true
    await mirror.start()
    const first = differs(lines).length
    expect(first).toBeGreaterThan(0)
    await mirror.refresh()
    await mirror.refresh()
    expect(differs(lines)).toHaveLength(first)
    world.checkDiffers = false
    world.answer = 'PROXY proxy.test:3128'
    await mirror.refresh()
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    world.checkDiffers = true
    world.answer = 'DIRECT'
    await mirror.refresh()
    expect(differs(lines)).toHaveLength(2 * first)
    mirror.stop()
  })

  it('says the plain copy\'s own check too, where no bridge listens to carry a setting the composed script did not pass', async () => {
    const { mirror, world, lines } = setup(MANUAL, { bridgePort: undefined })
    world.checkDiffers = true
    await mirror.start()
    expect(differs(lines).some((line) => line.includes('plain copy'))).toBe(true)
    expect(differs(lines).some((line) => line.includes('composed script'))).toBe(true)
    mirror.stop()
  })
})

describe('a search for a script (automatic detection) whose composed script differs from Chromium\'s answer', () => {
  it('is checked again after a fresh read, and takes the composed script when the second check agrees', async () => {
    const { mirror, world, lines } = setup({ kind: 'detect' }, { source: 'windows' })
    world.differingChecks = 1
    await mirror.start()
    expect(world.checks).toBe(2)
    expect(world.reads).toBe(2)
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'mirrored', reason: 'copied', config: 'composed', check: 'agrees' })
    expect(mirror.isBridge(mirror.config())).toBe(false)
    expect(lines.join('\n')).not.toContain('carried by the bridge')
    expect(differs(lines)).toEqual(['[route] check differs (windows, detect, composed script, first check, a second follows): https://example.com/: system DIRECT, check PROXY (differs); http://example.com/: system DIRECT, check PROXY (differs)'])
    mirror.stop()
  })

  it('is the bridge\'s once it differs after the fresh read as well, and says both checks', async () => {
    const { mirror, world, lines } = setup({ kind: 'detect' }, { source: 'windows' })
    world.checkDiffers = true
    await mirror.start()
    expect(world.checks).toBe(2)
    expect(world.reads).toBe(2)
    expect(mirror.config()).toEqual(BRIDGE)
    expect(mirror.status()).toMatchObject({ mode: 'detect', state: 'bridged', reason: 'disagrees', config: 'bridge', check: 'differs' })
    expect(differs(lines).map((line) => line.replace(/:.*/, ''))).toEqual([
      '[route] check differs (windows, detect, composed script, first check, a second follows)',
      '[route] check differs (windows, detect, composed script, second check, after a fresh read)'
    ])
    expect(lines).toContain('[route] system proxy: carried by the bridge (windows, detect, disagrees)')
    mirror.stop()
  })

  it('is judged the same way for settings that name no proxy: one difference that goes away leaves the composed script', async () => {
    const { mirror, world } = setup({ kind: 'none' })
    world.differingChecks = 1
    await mirror.start()
    expect(world.checks).toBe(2)
    expect(mirror.status()).toMatchObject({ mode: 'none', state: 'mirrored', config: 'composed', check: 'agrees' })
    mirror.stop()
  })

  it('is not read again or checked again where the first check agrees', async () => {
    const { mirror, world } = setup({ kind: 'detect' })
    await mirror.start()
    expect(world.checks).toBe(1)
    expect(world.reads).toBe(1)
    expect(mirror.status()).toMatchObject({ state: 'mirrored', config: 'composed' })
    mirror.stop()
  })
})

describe('the words for an answer', () => {
  it.each<[string | undefined, string]>([
    ['DIRECT', 'DIRECT'],
    ['PROXY corp-proxy.test:3128', 'PROXY'],
    ['PROXY 127.0.0.1:41000', 'PROXY (this computer)'],
    ['PROXY localhost:8080', 'PROXY (this computer)'],
    ['SOCKS5 10.1.2.3:1080; DIRECT', 'SOCKS5 then DIRECT'],
    ['proxy a:1', 'PROXY'],
    ['', 'empty'],
    [' ; ', 'empty'],
    ['<script>alert(1)</script>', 'other'],
    [undefined, 'no answer']
  ])('says %j as %j', (answer, words) => {
    expect(answerWords(answer)).toBe(words)
  })
})
