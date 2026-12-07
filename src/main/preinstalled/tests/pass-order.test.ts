import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const boot = readFileSync(new URL('../../index.ts', import.meta.url), 'utf8')
const at = (text: string): number => {
  const found = boot.indexOf(text)
  expect(found, `${text} is in the boot`).toBeGreaterThan(-1)
  return found
}

describe('the order of the start around the packets\' first pass', () => {
  it('adds the packages the build carries once the standards are installed, the stores are read and the verifier is configured, so each is checked as a runtime install is', () => {
    expect(at('installStandards(ctx')).toBeLessThan(at('shell.settings.load()'))
    expect(at('shell.settings.load()')).toBeLessThan(at('configureVerifier({'))
    expect(at('configureVerifier({')).toBeLessThan(at('ctx.integrationInstall?.addPackets?.()'))
  })

  it('reads the rows the pass adds only after it: the settings carried to them, the built-ins that follow them and the extension rows', () => {
    const added = at('ctx.integrationInstall?.addPackets?.()')
    for (const after of ['migrateScoreProvider(', 'carryAndMigrateLoadOrder(', 'migrateCarriedSettings(', 'startBuiltins(', 'restoreExtensionEntries(']) expect(at(after)).toBeGreaterThan(added)
  })

  it('starts the tail after the pass, so a packet\'s extension is added before the tail loads the extensions and before web pages may load', () => {
    expect(at('ctx.integrationInstall?.addPackets?.()')).toBeLessThan(at('startTail({'))
  })

  it('watches the load order before the pass, so a host built while it runs is put to sleep when a packet it reads through is added', () => {
    expect(at('configureVerifier({')).toBeLessThan(at('watchLoadOrder(watched'))
    expect(at('watchLoadOrder(watched')).toBeLessThan(at('settleInstalledSources()'))
    expect(at('settleInstalledSources()')).toBeLessThan(at('ctx.integrationInstall?.addPackets?.()'))
  })
})
