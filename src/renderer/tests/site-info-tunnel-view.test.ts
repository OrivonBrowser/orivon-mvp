import { describe, expect, it } from 'vitest'
import type { BrowserTunnel, SiteTunnel } from '../../main/permissions/site-info.js'
import { extensionsHint, nodeOnlyHint, storageNotice, tunnelHint } from '../site-info/tunnel-view.js'
import { VIEWS } from './tunnel-fixtures.js'

const base: SiteTunnel = { via: null, following: true, subject: 'site', blocked: {}, notices: { nym: 'nym' }, nodeOnly: false, unreadable: false, defaultKind: 'nym', tunnels: VIEWS, proxy: { address: '', users: { sites: 0, apps: 0, tabs: 0, everything: false } } }

// The DOM is covered by the end-to-end spec that switches a website on; these are the words.

describe('the notice before a website moves into a profile', () => {
  it('names Nym\'s profile the tunnel profile, in these words', () => {
    expect(storageNotice('nym')).toBe('This site moves to your tunnel profile. You\'ll sign in to it again once, and what it stores stays apart from your normal browsing.')
  })

  it('names the proxy\'s profile as the tunnel profile too', () => {
    expect(storageNotice('socks5')).toBe('This site moves to your tunnel profile. You\'ll sign in to it again once, and what it stores stays apart from your normal browsing.')
  })

  it('names the profile of the installed tunnel the tunnel profile too', () => {
    expect(storageNotice('t-tor')).toBe('This site moves to your tunnel profile. You\'ll sign in to it again once, and what it stores stays apart from your normal browsing.')
  })

  it('says the sign-ins stay as in normal browsing, and only the rest apart, while the cookies are shared', () => {
    expect(storageNotice('nym', true)).toBe('This site moves to your tunnel profile. You\'ll stay signed in as in normal browsing, and what else it stores stays apart from your normal browsing.')
    expect(storageNotice('direct', true)).toContain('your direct profile')
    expect(storageNotice('nym', false)).toBe(storageNotice('nym'))
  })

  it('names the direct profile the same way', () => {
    expect(storageNotice('direct')).toBe('This site moves to your direct profile. You\'ll sign in to it again once, and what it stores stays apart from your normal browsing.')
  })
})

describe('the hint under the tunnel switch', () => {
  it('has nothing to add for an ordinary website', () => {
    expect(tunnelHint(base)).toBeUndefined()
    expect(tunnelHint({ ...base, via: 'nym' })).toBeUndefined()
  })

  it('has nothing to say about a tunnel that cannot be chosen: its row does', () => {
    expect(tunnelHint({ ...base, blocked: { socks5: 'no-proxy', nym: 'off' } })).toBeUndefined()
  })

  it('names the integration whose scheme only a node reads, and says its address does not open while the tunnel is on for it, before and after the switch is turned on', () => {
    const swarm = { ...base, nodeOnly: true, nodeOnlyBy: 'Swarm' }
    expect(tunnelHint(swarm)).toBe('Swarm loads this address only from a program on this computer, which does not go through your tunnel, so it does not open while the tunnel is on for it.')
    expect(tunnelHint({ ...swarm, via: 'nym' })).toBe(nodeOnlyHint('Swarm'))
    expect(tunnelHint({ ...swarm, nodeOnlyBy: 'Relay from relay.example' })).toContain('Relay from relay.example loads this address only from a program on this computer')
  })

  it('still speaks when main handed the flag without a name, and says nothing of the nodes when it is off', () => {
    expect(tunnelHint({ ...base, nodeOnly: true })).toBe(nodeOnlyHint('The integration that serves it'))
    expect(tunnelHint({ ...base, nodeOnlyBy: 'Swarm' })).toBeUndefined()
  })

  describe('while the nodes follow the tunnel', () => {
    const browser = (over: Partial<BrowserTunnel> = {}): BrowserTunnel => ({ via: 'nym', defaultKind: 'nym', nodes: true, blocked: {}, proxy: base.proxy, unreadable: false, tabs: [], tunnels: VIEWS, ...over })
    const swarm: SiteTunnel = { ...base, nodeOnly: true, nodeOnlyBy: 'Swarm' }

    it('has no hint for the site that is on that tunnel, since the node reads the address through it', () => {
      expect(tunnelHint({ ...swarm, defaultKind: 'nym', via: 'nym' }, browser())).toBeUndefined()
    })

    it('keeps it for a site on no tunnel of its own yet, until the switch is turned on', () => {
      expect(tunnelHint({ ...swarm, defaultKind: 'nym', via: null }, browser())).toBe(nodeOnlyHint('Swarm'))
    })

    it('keeps it for a site on another tunnel than the nodes\', which they do not serve', () => {
      expect(tunnelHint({ ...swarm, defaultKind: 'nym', via: 'socks5' }, browser())).toBe(nodeOnlyHint('Swarm'))
    })

    it('keeps it while the nodes run direct: the setting is off, the browser is on no tunnel, or the popup does not know', () => {
      expect(tunnelHint(swarm, browser({ nodes: false }))).toBe(nodeOnlyHint('Swarm'))
      expect(tunnelHint(swarm, browser({ via: null }))).toBe(nodeOnlyHint('Swarm'))
      expect(tunnelHint(swarm)).toBe(nodeOnlyHint('Swarm'))
    })

    it('never hides the reason the switch is fixed', () => {
      expect(tunnelHint({ ...swarm, unreadable: true }, browser())).toContain('could not read your tunnel settings')
    })
  })

  it('says why the switch is fixed when the list of tunnel settings cannot be read', () => {
    expect(tunnelHint({ ...base, unreadable: true, via: 'nym' })).toContain('could not read your tunnel settings')
    expect(tunnelHint({ ...base, unreadable: true, via: 'nym' })).toContain('through the tunnel Orivon starts with when that has no address')
  })
})

describe('the extensions a website in a profile keeps', () => {
  it('names them and says what stays with normal browsing', () => {
    expect(extensionsHint(['uBlock Origin', 'Dark Reader'], 'nym')).toBe('Your extensions run in the tunnel profile too: uBlock Origin, Dark Reader. Each profile keeps its own settings for them, and their side panels and keyboard shortcuts work only in your normal browsing.')
    expect(extensionsHint(['Dark Reader'], 't-tor')).toContain('run in the tunnel profile too')
    expect(extensionsHint(['uBlock Origin'], 'direct')).toBe('Your extensions run in the direct profile too: uBlock Origin. They run only while a site of this profile is open. Each profile keeps its own settings for them, and their side panels and keyboard shortcuts work only in your normal browsing.')
    expect(extensionsHint(['Dark Reader'], 'direct')).toContain('direct profile')
  })

  it('says nothing when no extension reaches the site or the website is not in a profile', () => {
    expect(extensionsHint([], 'nym')).toBeUndefined()
    expect(extensionsHint(['Dark Reader'], undefined)).toBeUndefined()
  })
})
