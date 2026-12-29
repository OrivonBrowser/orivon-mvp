// What a report calls a tunnel: `proxy`, a package of the build by its name, and `installed` for any other. The key of an installed tunnel is a hash of the site it came from, which anybody
// with a list of tunnel sites can turn back, so no part of a report holds one.
import { afterEach, describe, expect, it } from 'vitest'
import { tabChoiceCounts } from '../../shell/tab-tunnel-facts.js'
import { tunnelKeyOf } from '../../route/tunnel-keys.js'
import { buildDiagnostics, reportedSettings } from '../diagnostics-facts.js'
import { setTunnelReader, tunnelWord } from '../tunnel-hook.js'
import { FACTS } from './report-fixtures.js'

const KEY = tunnelKeyOf('integration:https://private-tunnel.example#relay')
const words = (): void => { setTunnelReader(() => [], (key) => key === 'nym' ? 'Nym mixnet' : 'installed') }
afterEach(() => { setTunnelReader(() => []) })

describe('the word a report has for a tunnel', () => {
  it('is the same as its `tunnels` block uses, for a key, and leaves what is no tunnel\'s key as it is', () => {
    words()
    expect(['socks5', 'nym', KEY, 'integration', 'direct', 'own', ''].map(tunnelWord)).toEqual(['proxy', 'Nym mixnet', 'installed', 'installed', 'direct', 'own', ''])
  })

  it('is `installed` for a tunnel nothing can name: before the reader is there, or while it fails', () => {
    expect([KEY, 'nym', 'socks5'].map(tunnelWord)).toEqual(['installed', 'installed', 'proxy'])
    setTunnelReader(() => [], () => { throw new Error('not up') })
    expect(tunnelWord(KEY)).toBe('installed')
  })

  it('stands for the key in the settings, in the hosts\' routes and in the count of tabs, so no key reaches a report', () => {
    words()
    const settings = reportedSettings((key) => key === 'network.route.kind' ? KEY : 'x')
    expect(settings['network.route.kind']).toBe('installed')

    const host = (route: string) => ({ kind: 'page', background: false, source: 'installed', state: 'live', route })
    const { hosts } = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: [host(KEY), host('nym'), host('own')], owes: { hosts: 0, spaces: 0 } } }).integrationHosts
    expect(hosts.map(({ route }) => route)).toEqual(['installed', 'Nym mixnet', 'own'])

    const tabs = [KEY, tunnelKeyOf('integration:https://second.example#relay'), 'nym', 'direct']
    const windows = { all: () => [{ window: { isDestroyed: () => false }, tabs: { ids: () => tabs, record: (id: string) => ({ tunnelChoice: id }), liveWebContents: () => undefined } }] } as never
    const counts = tabChoiceCounts(windows, tunnelWord)
    expect(counts).toEqual({ proxy: 0, direct: 1, installed: 2, 'Nym mixnet': 1 })
    expect(JSON.stringify([settings, hosts, counts])).not.toMatch(/t-[0-9a-f]{16}/)
  })
})
