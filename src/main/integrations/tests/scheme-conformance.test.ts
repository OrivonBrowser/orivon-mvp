import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { schemeFile } from '../../../standards/schemes/index.js'
import { schemeConformance } from '../scheme-conformance.js'

const protocol = (...schemes: string[]): Integration => ({ type: 'protocol', id: 'p', name: 'P', hosting: 'page', entry: 'index.html', schemes })

const OFFLINE = (schemeFile('web3')?.vectors ?? []).filter((vector) => vector.live !== true).length

/** A page that answers every call as the standard for `web3` says to, for the calls the offline vectors make. */
const refusesEverything: ConformanceInvoke = async (fn) => {
  if (fn === 'canonical') return { name: null, refusal: 'This page answers for no address.' }
  if (fn === 'mount') return { mountId: null, identity: null, problem: 'refused', detail: 'This page answers for no address.' }
  throw Object.assign(new Error('not a mount'), { code: 'invalid' })
}

describe('holding a protocol row to the scheme files Orivon defines', () => {
  it('runs the offline vectors of the scheme the row serves, and counts the ones that expect a value as answered', async () => {
    const report = await schemeConformance(protocol('web3'), 'PROTOCOL_0_1', refusesEverything)
    expect(report?.ran).toBe(OFFLINE)
    expect(report?.skipped).toBe(1)
    expect(report?.failed.length).toBeGreaterThan(0)
  })

  it('reports each vector a row answers differently from the file, with the function and why', async () => {
    const report = await schemeConformance(protocol('web3'), 'PROTOCOL_0_1', refusesEverything)
    expect(report?.failed.map((failure) => failure.fn)).toContain('canonical')
    expect(report?.failed.every((failure) => failure.reason.length > 0)).toBe(true)
  })

  it('has nothing to say of a row that serves no scheme with a file, of a code that is not the protocol code, or of a type that is not a protocol', async () => {
    const never: ConformanceInvoke = async () => { throw new Error('this must not be asked') }
    expect(await schemeConformance(protocol('fixproto'), 'PROTOCOL_0_1', never)).toBeUndefined()
    expect(await schemeConformance(protocol('web3'), 'ETH_NET_0_1', never)).toBeUndefined()
    expect(await schemeConformance({ type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' }, 'PROTOCOL_0_1', never)).toBeUndefined()
  })

  it('holds a row that lists a scheme with a file beside one without to the file alone', async () => {
    const both = await schemeConformance(protocol('fixproto', 'web3'), 'PROTOCOL_0_1', refusesEverything)
    const alone = await schemeConformance(protocol('web3'), 'PROTOCOL_0_1', refusesEverything)
    expect(both).toEqual(alone)
  })
})
