// A tab in a temporary routed session counts, for what a website's script dials, as a tab set to the tunnel that session goes through.
import { describe, expect, it } from 'vitest'
import { socketChoices } from '../tab-tunnel-facts.js'
import { tunnelAcrossTabs } from '../../route/tab-tunnel.js'
import type { WindowRegistry } from '../window-registry.js'

const SITE = 'https://news.example'
const TEMPORARY = 'orivon-route-tab-abc'

function windows (...tabs: Array<{ partition?: string, tunnelChoice?: string, url: string }>): Pick<WindowRegistry, 'all'> {
  return {
    all: () => [{
      window: { isDestroyed: () => false },
      tabs: {
        ids: () => tabs.map((_, at) => String(at)),
        record: (id: string) => tabs[Number(id)],
        liveWebContents: (id: string) => ({ getURL: () => tabs[Number(id)]?.url ?? '' })
      }
    }]
  } as unknown as Pick<WindowRegistry, 'all'>
}

const temporaryTunnelOf = (partition: string | undefined): 'socks5' | undefined => partition === TEMPORARY ? 'socks5' : undefined
const choices = (registry: Pick<WindowRegistry, 'all'>, isApp = false): unknown => socketChoices(registry, temporaryTunnelOf, SITE, () => isApp)

describe('the choices a website\'s sockets are judged by', () => {
  it('take the tunnel of a temporary session that shows it, beside a plain tab that gives none', () => {
    const found = choices(windows({ partition: TEMPORARY, url: `${SITE}/a` }, { url: `${SITE}/b` }))
    expect(found).toEqual(['socks5', undefined])
    expect(tunnelAcrossTabs(found as never, SITE, undefined, undefined)).toBe('socks5')
  })

  it('are refused where another tab asks for another tunnel', () => {
    const found = choices(windows({ partition: TEMPORARY, url: SITE }, { tunnelChoice: 'nym', url: SITE }))
    expect(tunnelAcrossTabs(found as never, SITE, undefined, undefined)).toBe('refused')
  })

  it('are none when no tab with a tunnel shows it, and for an installed app', () => {
    expect(choices(windows({ partition: TEMPORARY, url: 'https://other.example' }, { url: SITE }))).toBeUndefined()
    expect(choices(windows({ partition: TEMPORARY, url: SITE }), true)).toBeUndefined()
  })
})
