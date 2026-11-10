import { describe, expect, it } from 'vitest'
import type { Unreachable } from '../../../protocols/ipfs-node/reach.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { GOT_IT, UNREACHABLE_TITLE, WHY, optionsFor, unreachableSheet } from '../reach-sheet.js'

const REASONS: readonly Unreachable[] = ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel']

describe('the sheet that says visitors cannot open the site', () => {
  it('opens with the plain sentence and the reason, for every reason the contract names', () => {
    for (const reason of REASONS) {
      const spec = unreachableSheet(reason, 51_234, 'garden.example')
      expect(spec.title).toBe(UNREACHABLE_TITLE)
      expect(spec.title).toBe('Visitors cannot open this site now')
      expect(spec.message).toBe(WHY[reason])
      expect(spec.kind).toBe('notice')
      expect(spec.origin).toBe('garden.example')
    }
    expect(WHY['no-port-mapping']).toBe('Your router does not offer automatic port opening, so nobody outside your network can dial this computer.')
  })

  it('lists the options in the order that costs least: the router, a port by hand, IPv6, a relay, a pinning service', () => {
    const options = optionsFor('no-port-mapping', 51_234)
    expect(options).toHaveLength(5)
    expect(options[0]).toMatch(/UPnP or NAT-PMP/)
    expect(options[1]).toBe('Forward TCP port 51234 to this computer, by hand, in your router')
    expect(options[2]).toMatch(/IPv6/)
    expect(options[3]).toMatch(/relay/)
    expect(options[3]).toMatch(/sees this computer's address and every visit, and must send no limits/)
    expect(options[4]).toMatch(/pinning service/)
  })

  it('numbers the options in the detail and states the cost to the address', () => {
    const spec = unreachableSheet('blocked', 51_234)
    expect(spec.detail).toContain('What you can do, in this order:\n1. Switch on UPnP')
    expect(spec.detail).toContain('\n5. Keep a copy at a pinning service')
    expect(spec.detail).toContain('shows visitors and the network its public internet address')
  })

  it('names no port to forward when the node has none yet', () => {
    expect(optionsFor('no-port-mapping', undefined)[1]).toBe('Forward the TCP port this computer listens on to it, by hand, in your router')
  })

  it('offers, for a node that follows the tunnel, to stop that, then the relay and the pinning service, and no router steps', () => {
    const options = optionsFor('tunnel', 51_234)
    expect(options[0]).toMatch(/through the tunnel/)
    expect(options.join('\n')).not.toMatch(/UPnP|Forward TCP|IPv6/)
    expect(options.join('\n')).toMatch(/relay/)
    expect(options.join('\n')).toMatch(/pinning service/)
  })

  it('has one way out, which is OK, and no word of any other product', () => {
    for (const reason of REASONS) {
      const spec = unreachableSheet(reason, 51_234)
      expect(spec.buttons).toEqual([GOT_IT])
      expect(spec.cancelId).toBe(0)
      expect(JSON.stringify(spec)).not.toMatch(/Kubo|Freedom|Brave/)
    }
  })

  it('is drawn whole: the panel cuts nothing of it', () => {
    for (const reason of REASONS) {
      const spec = unreachableSheet(reason, 51_234, 'garden.example')
      const cleaned = normaliseSpec(spec)
      expect(cleaned.detail).toBe(spec.detail)
      expect(cleaned.message).toBe(spec.message)
      expect(cleaned.title).toBe(spec.title)
    }
  })
})
