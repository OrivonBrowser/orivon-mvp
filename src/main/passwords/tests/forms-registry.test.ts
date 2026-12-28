import { describe, expect, it } from 'vitest'
import { allProfiles, profilePartition } from '../../route/site-partition.js'
import type { ShellServices } from '../../shell/shell-services.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { formsFor } from '../forms-registry.js'
import { memoryVault } from '../vault.js'

const ORIGIN = 'https://site.example'

/** Whether the watcher is on for a tab of a window whose tab runs in `partition`. */
function watched (partition: string | undefined): boolean {
  const window = { tabs: { partitionOf: () => partition } } as unknown as ShellWindow
  const services = { passwords: memoryVault(), savedPasswords: { on: () => true }, settings: { get: () => true }, isPrivate: false } as unknown as ShellServices
  return formsFor(window, services).config('t1', ORIGIN).enabled
}

describe('which tabs the password watcher serves', () => {
  it('serves a website in the shared session', () => {
    expect(watched(undefined)).toBe(true)
  })

  it('serves a website that runs in a tunnel\'s session, which is still a website', () => {
    for (const profile of allProfiles()) {
      expect(watched(profilePartition(profile, true))).toBe(true)
      expect(watched(profilePartition(profile, false))).toBe(true)
    }
  })

  it('stays out of an app that runs in a partition of its own, which signs in by itself', () => {
    expect(watched('persist:app-0123456789abcdef')).toBe(false)
  })
})
