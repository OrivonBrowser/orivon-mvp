import { describe, expect, it } from 'vitest'
import type { Unreachable } from '../../../protocols/ipfs-node/reach.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { GOT_IT, UNREACHABLE_TITLE, WHY, optionsFor, unreachableSheet } from '../reach-sheet.js'

const REASONS: readonly Unreachable[] = ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel', 'symmetric-nat', 'no-public-relay']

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
    expect(options[3]).toMatch(/sees this computer's address and every visit, so it must not limit the connections it carries/)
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

  describe('when the hole could not be punched', () => {
    it('says what each failure means in fixed words', () => {
      expect(WHY['symmetric-nat']).toBe('Your router gives each computer it talks to a different port, so the hole punched in it for one visitor does not work for the next.')
      expect(WHY['no-public-relay']).toBe('No public relay answered, so no hole could be punched in your router for visitors to come through.')
    })

    it('offers the router, a relay the person names and a pinning service, and no step that needs a port this computer listens on', () => {
      for (const reason of ['symmetric-nat', 'no-public-relay'] as const) {
        const options = optionsFor(reason, 51_234)
        expect(options).toHaveLength(3)
        expect(options[0]).toMatch(/UPnP or NAT-PMP/)
        expect(options[1]).toMatch(/^Name a relay in Settings under Web3/)
        expect(options[2]).toMatch(/pinning service/)
        expect(options.join('\n')).not.toMatch(/Forward|IPv6|51234/)
      }
    })

    it('offers, once the node listens on its port again, the router, a relay, the port by hand, IPv6 and a pinning service, in that order', () => {
      for (const reason of ['symmetric-nat', 'no-public-relay'] as const) {
        const options = optionsFor(reason, 51_234, true)
        expect(options).toHaveLength(5)
        expect(options[0]).toMatch(/UPnP or NAT-PMP/)
        expect(options[1]).toMatch(/^Name a relay in Settings under Web3/)
        expect(options[2]).toBe('Forward TCP port 51234 to this computer, by hand, in your router')
        expect(options[3]).toBe('Use IPv6, when your provider and router give this computer a public IPv6 address')
        expect(options[4]).toMatch(/pinning service/)
      }
    })

    it('names the port by hand in the same words as the notice for a router that opens none', () => {
      const router = optionsFor('no-port-mapping', 51_234)
      const fallback = optionsFor('symmetric-nat', 51_234, true)
      expect(fallback).toContain(router[1])
      expect(fallback).toContain(router[2])
      expect(optionsFor('symmetric-nat', undefined, true)).toContain(optionsFor('no-port-mapping', undefined)[1])
    })

    it('keeps the words of the reason when the node listens, and numbers five options', () => {
      const spec = unreachableSheet('symmetric-nat', 51_234, 'garden.example', true)
      expect(spec.message).toBe(WHY['symmetric-nat'])
      expect(spec.detail).toContain('What you can do, in this order:\n1. Switch on UPnP')
      expect(spec.detail).toContain('\n3. Forward TCP port 51234 to this computer')
      expect(spec.detail).toContain('\n5. Keep a copy at a pinning service')
    })

    it('says nothing different for the reasons that never came from a node that punches, whether or not the node listens', () => {
      for (const reason of ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel'] as const) {
        expect(optionsFor(reason, 51_234, true), reason).toEqual(optionsFor(reason, 51_234))
      }
    })

    it('carries nothing from the network: the sheet is the same for any port and any origin but the origin it was asked for', () => {
      for (const reason of ['symmetric-nat', 'no-public-relay'] as const) {
        const { origin: _a, ...first } = unreachableSheet(reason, 51_234, 'garden.example')
        const { origin: _b, ...second } = unreachableSheet(reason, undefined, 'other.example')
        expect(second).toEqual(first)
      }
    })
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
