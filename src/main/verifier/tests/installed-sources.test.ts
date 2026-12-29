import { describe, expect, it, vi } from 'vitest'
import type { EndpointSource, GatherSource } from '../../../protocols/verifier-host/protocol.js'
import { InstalledSources } from '../installed-sources.js'

const MIRROR: EndpointSource = { row: 'https://source.example#mirror', record: 'ipfs', endpoint: 'https://gateway.example', name: 'Example mirror' }
const ARW: GatherSource = { row: 'https://source.example#arw', record: 'arw', name: 'Arweave example' }
const BEE: EndpointSource = { row: 'https://source.example#bee', record: 'ipfs', endpoint: 'https://gateway.example', name: 'Mirror' }

function rig (first: readonly EndpointSource[] = []) {
  let sources = first
  const installed = new InstalledSources()
  installed.configure({ endpointSources: () => sources, installedRows: () => ({ [MIRROR.row]: { type: 'ipfs', name: MIRROR.name } }) })
  return { installed, set: (next: readonly EndpointSource[]) => { sources = next } }
}

describe('InstalledSources', () => {
  it('has no source and no installed row until it is configured', () => {
    const none = new InstalledSources()
    expect(none.forHost()).toEqual([])
    expect(none.rows()).toEqual({})
    expect(none.changed()).toBe(false)
  })

  it('reads the sources and the rows again each time, from what it was given', () => {
    const { installed, set } = rig([MIRROR])
    expect(installed.forHost()).toEqual([MIRROR])
    set([MIRROR, BEE])
    expect(installed.forHost()).toEqual([MIRROR, BEE])
    expect(installed.rows()).toEqual({ [MIRROR.row]: { type: 'ipfs', name: 'Example mirror' } })
  })

  it('keeps what it was given for one of the two when only the other is configured again', () => {
    const { installed } = rig([MIRROR])
    installed.configure({ installedRows: () => ({}) })
    expect(installed.forHost()).toEqual([MIRROR])
    expect(installed.rows()).toEqual({})
  })

  it('says a source added, taken away or pointed elsewhere is a change, once, against the set the host was built with', () => {
    const { installed, set } = rig()
    installed.forHost()
    expect(installed.changed()).toBe(false)
    set([MIRROR])
    expect(installed.changed()).toBe(true)
    expect(installed.changed()).toBe(false)
    set([{ ...MIRROR, endpoint: 'https://other.example' }])
    expect(installed.changed()).toBe(true)
    set([])
    expect(installed.changed()).toBe(true)
  })

  it('does not call a set the host was just built with a change, even when sources were there before it was built', () => {
    const { installed } = rig([MIRROR])
    expect(installed.changed()).toBe(true)
    installed.forHost()
    expect(installed.changed()).toBe(false)
  })

  it('puts a host to sleep that was built before the sources there are now, once, and never one built with them', () => {
    const { installed, set } = rig()
    const idle = vi.fn()
    installed.forHost()
    set([MIRROR])
    installed.settle(idle)
    expect(idle).toHaveBeenCalledTimes(1)
    installed.settle(idle)
    expect(idle).toHaveBeenCalledTimes(1)
    set([MIRROR, BEE])
    installed.forHost()
    installed.settle(idle)
    expect(idle).toHaveBeenCalledTimes(1)
  })

  it('calls the same sources in another order a change', () => {
    const { installed, set } = rig([MIRROR, BEE])
    installed.forHost()
    set([BEE, MIRROR])
    expect(installed.changed()).toBe(true)
  })

  describe('the sources that run as pages', () => {
    function gatherRig (first: readonly GatherSource[] = []) {
      let sources = first
      const installed = new InstalledSources()
      installed.configure({ gatherSources: () => sources })
      return { installed, set: (next: readonly GatherSource[]) => { sources = next } }
    }

    it('has none until it is configured, and gives the host the set as of the last time the host was built', () => {
      expect(new InstalledSources().gatherForHost()).toEqual([])
      const { installed, set } = gatherRig([ARW])
      expect(installed.gatherForHost(), 'before a host is built').toEqual([])
      installed.forHost()
      expect(installed.gatherForHost()).toEqual([ARW])
      set([])
      expect(installed.gatherForHost(), 'until the next time').toEqual([ARW])
    })

    it('says a source added, taken away or renamed is a change, once, against the set the host was built with', () => {
      const { installed, set } = gatherRig()
      installed.forHost()
      expect(installed.changed()).toBe(false)
      set([ARW])
      expect(installed.changed()).toBe(true)
      expect(installed.changed()).toBe(false)
      set([{ ...ARW, name: 'Renamed' }])
      expect(installed.changed()).toBe(true)
      set([])
      expect(installed.changed()).toBe(true)
    })
  })
})
