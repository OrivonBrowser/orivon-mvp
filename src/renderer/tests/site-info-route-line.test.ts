import { describe, expect, it } from 'vitest'
import { routeLineWords } from '../site-info/route-line.js'

// The words the popover shows for a routed site; the DOM is covered by the end-to-end spec that routes a site kept offline.

describe('the route line', () => {
  it('says the site\'s traffic goes through the person\'s tunnel while it works', () => {
    expect(routeLineWords('ok')).toBe('This site\'s traffic goes through your tunnel.')
    expect(routeLineWords('idle')).toBe(routeLineWords('ok'))
  })

  it('says the traffic is stopped, not sent directly, when the tunnel is not answering or not set', () => {
    expect(routeLineWords('down')).toBe('Your tunnel is not answering, so this site\'s traffic is stopped.')
    expect(routeLineWords('no-proxy')).toBe('No tunnel is set, so this site\'s traffic is stopped.')
  })

  it('says a page opened through the proxy from a routed site goes through it and keeps nothing', () => {
    expect(routeLineWords('temporary')).toBe('This page goes through your tunnel, and nothing it stores is kept once its last tab is closed.')
  })
})

describe('routeLineWords for a tab', () => {
  it('says the tab\'s traffic goes through the tunnel, and stops when it does not answer', () => {
    expect(routeLineWords('ok', undefined, 'tab')).toBe('This tab\'s traffic goes through your tunnel.')
    expect(routeLineWords('down', undefined, 'tab')).toBe('Your tunnel is not answering, so this tab\'s traffic is stopped.')
    expect(routeLineWords('no-proxy', undefined, 'tab')).toBe('No tunnel is set, so this tab\'s traffic is stopped.')
    expect(routeLineWords('moving', undefined, 'tab')).toContain('This tab is not on your tunnel yet')
  })

  it('says what Nym is doing for the tab through Nym', () => {
    expect(routeLineWords('ok', { state: 'off' }, 'tab')).toBe('This tab\'s traffic goes through Nym.')
    expect(routeLineWords('down', { state: 'off' }, 'tab')).toBe('Nym is not answering, so this tab\'s traffic is stopped.')
  })
})

