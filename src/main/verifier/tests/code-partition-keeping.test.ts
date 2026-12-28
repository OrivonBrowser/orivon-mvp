// The stamp of a site's space is handed to an integration for a call that keeps something: the keep is recorded first, so Delete finds the site again and lets go of what the integration kept for it.
import { describe, expect, it, vi } from 'vitest'
import type { HostSupervisor } from '../host-supervisor.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { originOfKeeper } from '../code-partitions.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'

function requestsWith (noteKept: (principal: string) => void, noteRead?: (principal: string, topOrigin?: string) => void): ReturnType<typeof createVerifierRequests> {
  const gate = new ListeningGate(10_000)
  gate.starting()
  return createVerifierRequests({
    startHost: () => {}, listeningGate: gate, supervisor: () => ({ request: vi.fn() }) as unknown as HostSupervisor, choiceOf: () => ({}),
    profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept, ...(noteRead !== undefined && { noteRead })
  })
}

const APP = 'https://app.example'
const STORE = integrationPrincipal('https://store.example', 'store') ?? ''

describe('verifierCodePartition', () => {
  it('records the principal as one that keeps before it hands the stamp out for a keep, and for nothing else', () => {
    const noted: string[] = []
    const requests = requestsWith((principal) => { noted.push(principal) })
    const read = requests.verifierCodePartition({ principal: APP, origin: APP, keeping: false })
    expect(noted).toEqual([])
    const kept = requests.verifierCodePartition({ principal: APP, origin: APP, keeping: true })
    expect(noted).toEqual([APP])
    expect(kept).toBe(read)
  })

  it('records a keep an integration makes inside the site\'s call against a principal of the site\'s own origin, which is neither the site nor the integration', () => {
    const noted: string[] = []
    const read: string[] = []
    const requests = requestsWith((principal) => { noted.push(principal) }, (principal) => { read.push(principal) })
    const pair = requests.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: true })
    expect(noted).toHaveLength(1)
    expect(noted[0]).not.toBe(APP)
    expect(noted[0]).not.toBe(STORE)
    expect(originOfKeeper(noted[0] ?? '')).toBe(APP)
    expect(read).toEqual(noted)
    expect(pair).not.toBe(requests.verifierCodePartition({ principal: APP, origin: APP, keeping: true }))
  })

  it('hands no stamp for a keep it could not record, so no keep starts that Delete could not find again', () => {
    const requests = requestsWith(() => { throw new Error('the record cannot be written') }, () => {})
    expect(() => requests.verifierCodePartition({ principal: APP, origin: APP, keeping: true })).toThrow('the record cannot be written')
    expect(() => requests.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: true })).toThrow('the record cannot be written')
    expect(() => requests.verifierCodePartition({ principal: APP, origin: APP, keeping: false })).not.toThrow()
    expect(() => requests.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: false })).not.toThrow()
  })

  it('records a pair when its space is first named, whether the call keeps or only reads, and hands no stamp when the record cannot be written', () => {
    const read: string[] = []
    const tops: Array<string | undefined> = []
    const requests = requestsWith(() => {}, (principal, topOrigin) => { read.push(principal); tops.push(topOrigin) })
    requests.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: false })
    expect(read).toHaveLength(1)
    expect(originOfKeeper(read[0] ?? '')).toBe(APP)
    // The record counts for the site at the root of the chain, which the pair is a principal of.
    expect(tops).toEqual([APP])
    requests.verifierCodePartition({ principal: APP, origin: APP, keeping: false })
    expect(read).toHaveLength(1)
    const failing = requestsWith(() => {}, () => { throw new Error('the record cannot be written') })
    expect(() => failing.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: false })).toThrow('the record cannot be written')
    expect(() => failing.verifierCodePartition({ principal: APP, origin: APP, keeping: false })).not.toThrow()
  })

  it('hands no pair a stamp where nothing records the spaces handed out', () => {
    const requests = requestsWith(() => {})
    expect(() => requests.verifierCodePartition({ principal: APP, through: STORE, origin: APP, keeping: false })).toThrow()
    expect(() => requests.verifierCodePartition({ principal: APP, origin: APP, keeping: false })).not.toThrow()
  })
})
