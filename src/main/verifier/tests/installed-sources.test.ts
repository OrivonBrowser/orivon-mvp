import { describe, expect, it } from 'vitest'
import type { EndpointSource } from '../../../protocols/verifier-host/protocol.js'
import { InstalledSources } from '../installed-sources.js'

const MIRROR: EndpointSource = { row: 'https://source.example#mirror', record: 'ipfs', endpoint: 'https://gateway.example', name: 'Example mirror' }
const BEE: EndpointSource = { row: 'https://source.example#bee', record: 'bzz', endpoint: 'https://bee.example', name: 'Bee' }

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

  it('calls the same sources in another order a change', () => {
    const { installed, set } = rig([MIRROR, BEE])
    installed.forHost()
    set([BEE, MIRROR])
    expect(installed.changed()).toBe(true)
  })
})
