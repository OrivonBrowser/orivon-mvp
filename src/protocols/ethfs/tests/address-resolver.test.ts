import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../../address.js'
import { ResolutionError } from '../../resolution/records.js'
import { createEthfsAddressResolvers } from '../address-resolver.js'
import { ETHFS } from '../descriptor.js'

const POINTER = `0x${'0a1b2c3d4e'.repeat(4)}`
const [resolver] = createEthfsAddressResolvers()

describe('the eth:// address resolver', () => {
  it('serves the scheme eth: and nothing else', () => {
    expect(resolver?.namespaces).toEqual(['eth:'])
  })

  it('resolves a File pointer to the one record that names it, taken from the address and so proven', async () => {
    expect(await resolver?.resolve(POINTER)).toEqual([{ type: 'contenthash', pointer: { kind: 'ethfs', pointer: POINTER }, provenance: { via: 'address' } }])
  })

  it('has one spelling: upper case is canonicalised, and a resolve of another spelling is refused', async () => {
    const upper = `0x${'0A1B2C3D4E'.repeat(4)}`
    expect(resolver?.canonicalName?.(upper)).toBe(POINTER)
    await expect(resolver?.resolve(upper)).rejects.toMatchObject({ failure: 'invalid-name' })
  })

  it.each(['snake.svg', 'vitalik.eth', POINTER.slice(0, -1), `${POINTER}0`, POINTER.replace('0x', ''), `${POINTER}/index.html`, '', 'x'.repeat(300)])('refuses %s with an error that names the form it accepts', async (name) => {
    expect(() => resolver?.canonicalName?.(name)).toThrow(ResolutionError)
    await expect(resolver?.resolve(name)).rejects.toMatchObject({ failure: 'invalid-name', message: expect.stringContaining('0x and 40 hexadecimal digits') as string })
  })
})

describe('the eth scheme', () => {
  const addresses = new ProtocolAddresses([ETHFS])

  it('is served at https://<pointer>.eth.orivon, shown as eth://<pointer>', () => {
    expect(addresses.servesScheme('eth')).toBe(true)
    expect(addresses.originFor('eth', POINTER)).toBe(`https://${POINTER}.eth.orivon`)
    expect(addresses.servedName(`${POINTER}.eth.orivon`)).toEqual({ namespace: 'eth:', name: POINTER })
    expect(addresses.displayUrl(`https://${POINTER}.eth.orivon/`)).toBe(`eth://${POINTER}/`)
  })

  it('sends a typed address to the scheme endpoint, which redirects to the canonical origin', () => {
    expect(addresses.servedUrl(`eth://${POINTER}`)).toBe(`https://eth.orivon/${POINTER}/`)
  })

  it('sends a name to the endpoint, which refuses it, instead of loading the name\'s own site', () => {
    expect(addresses.servedUrl('eth://vitalik.eth')).toBe('https://eth.orivon/vitalik.eth/')
  })

  it('words its loading screen', () => {
    expect(addresses.loadingScreenFor(`https://${POINTER}.eth.orivon/`)?.title).toBe('Loading from Ethereum')
  })
})
