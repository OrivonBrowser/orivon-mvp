// A key no tunnel answers to, at each place that reads a stored one: kept as it is, so the routes refuse it, and never read as none or as another tunnel.
import { describe, expect, it } from 'vitest'
import { defaultTunnelRow } from '../../integrations/builtins/tunnels.js'
import { isChoosable } from '../../settings/schema.js'
import { settingsFromFile } from '../../settings/settings-file.js'
import { canTunnel, profileOf, profilePartition } from '../site-partition.js'
import { isTabTunnelChoice, profileForTab } from '../tab-tunnel.js'

const GONE = 't-00000000000000bb'

describe('a key no tunnel answers to', () => {
  it('stays a tab\'s choice, in a profile of its own', () => {
    expect(isTabTunnelChoice(GONE)).toBe(true)
    expect(canTunnel('https://a.example')).toBe(true)
    expect(profileForTab(GONE, 'https://a.example', undefined)).toBe(GONE)
    expect(profileOf(GONE)).toBe(GONE)
    expect(profilePartition(GONE, true)).toBe('persist:tunnel-00000000000000bb-profile')
  })

  it('stays the saved default tunnel, and is not replaced by the build\'s own', () => {
    const read = settingsFromFile({ version: 2, values: { 'network.route.kind': GONE } })
    expect(read.overrides.get('network.route.kind')).toBe(GONE)
  })

  it('cannot be chosen by a command, and names no row as the default', () => {
    expect(isChoosable('network.route.kind', GONE)).toBe(false)
    expect(isChoosable('network.route.kind', 'tor')).toBe(false)
    expect(defaultTunnelRow([], GONE)).toBeUndefined()
  })
})
