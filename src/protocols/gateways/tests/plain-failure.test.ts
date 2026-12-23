import { describe, expect, it } from 'vitest'
import { plainFailure } from '../plain-failure.js'

const NODE = ['http://127.0.0.1:27263']
const PUBLIC = ['https://a.gateway', 'https://b.gateway']

describe('plainFailure', () => {
  it.each([
    [NODE, ['http://127.0.0.1:27263 answered 504'], 'The IPFS node on this computer found nobody who has this file.'],
    [NODE, ['http://127.0.0.1:27263 answered 404'], 'found nobody who has this file'],
    [NODE, ['http://127.0.0.1:27263: sent nothing in time (aborted)'], 'is still looking'],
    [NODE, ['http://127.0.0.1:27263: fetch failed'], 'could not reach the IPFS node on this computer'],
    [PUBLIC, ['https://a.gateway answered 404', 'https://b.gateway answered 502'], 'None of the public IPFS gateways'],
    [PUBLIC, ['https://a.gateway answered 429'], 'public IPFS gateways are asking Orivon to slow down'],
    [PUBLIC, [], 'could not reach the public IPFS gateways']
  ])('says what %j answering %j means, with no address or status in it', (sources, reasons, said) => {
    const { page } = plainFailure('IPFS', sources, reasons)
    expect(page).toContain(said)
    expect(page).not.toMatch(/https?:|\b\d{3}\b/)
  })

  it('keeps every answer for the log, once each', () => {
    expect(plainFailure('IPFS', NODE, ['x answered 504', 'x answered 504']).log).toBe('x answered 504')
  })

  it('says a lie was not used, naming what it was about and leaving that out of the log', () => {
    const { page, log } = plainFailure('Swarm', PUBLIC, ['lie'], 'chunk abc')
    expect(page).toContain('sent for chunk abc did not match')
    expect(log).toBe('lie')
  })
})
