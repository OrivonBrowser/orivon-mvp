// The check an address passes before a front dials it for a name, and the test build's seam that lets a fixture answer loopback.

import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function load (enabled: boolean) {
  if (enabled) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
  vi.resetModules()
  return await import('../front-addresses.js')
}

const SEAM = { ORIVON_TEST_NAME_FRONT_LOOPBACK: '1' }
const PRIVATE_AND_LOCAL = ['10.0.0.5', '192.168.1.20', '172.16.0.9', '169.254.169.254', '0.0.0.0', '::', 'fe80::1', 'fd00::1', '100.64.0.1', '224.0.0.1', '255.255.255.255']

describe('an ordinary build', () => {
  it.each(['93.184.216.34', '8.8.8.8', '2606:4700::1111'])('dials the public address %s', async (address) => {
    const { addressMayBeDialled } = await load(false)
    expect(addressMayBeDialled(address, {})).toBe(true)
  })

  it.each(['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1', ...PRIVATE_AND_LOCAL, 'shop.example', '2130706433', '0x7f.1', ''])('never dials %s, whatever the environment says', async (address) => {
    const { addressMayBeDialled } = await load(false)
    expect(addressMayBeDialled(address, {})).toBe(false)
    expect(addressMayBeDialled(address, SEAM)).toBe(false)
  })

  it('keeps the public addresses of an answer, in the order given', async () => {
    const { dialledAddresses } = await load(false)
    expect(dialledAddresses(['127.0.0.1', '8.8.8.8', '10.0.0.1', '1.1.1.1'], SEAM)).toEqual(['8.8.8.8', '1.1.1.1'])
  })
})

describe('a test build', () => {
  it('dials loopback only when the suite asks for it, and still no other range', async () => {
    const { addressMayBeDialled } = await load(true)
    for (const address of ['127.0.0.1', '127.1.2.3', '::1']) {
      expect(addressMayBeDialled(address, {})).toBe(false)
      expect(addressMayBeDialled(address, { ORIVON_TEST_NAME_FRONT_LOOPBACK: '0' })).toBe(false)
      expect(addressMayBeDialled(address, SEAM)).toBe(true)
    }
    for (const address of PRIVATE_AND_LOCAL) expect(addressMayBeDialled(address, SEAM)).toBe(false)
    expect(addressMayBeDialled('8.8.8.8', {})).toBe(true)
  })
})

describe('a URL about an address', () => {
  it('keeps the scheme, the port and the path, and names the address in place of the name', async () => {
    const { urlAboutAddress } = await load(false)
    expect(urlAboutAddress('https://shop.eth/', '93.184.216.34')).toBe('https://93.184.216.34/')
    expect(urlAboutAddress('https://shop.eth:8443/', '93.184.216.34')).toBe('https://93.184.216.34:8443/')
    expect(urlAboutAddress('http://shop.eth/', '93.184.216.34')).toBe('http://93.184.216.34/')
    expect(urlAboutAddress('https://shop.eth:80/', '93.184.216.34')).toBe('https://93.184.216.34:80/')
  })

  it('writes an IPv6 address in brackets, once', async () => {
    const { urlAboutAddress } = await load(false)
    expect(urlAboutAddress('https://shop.eth/', '2606:4700::1111')).toBe('https://[2606:4700::1111]/')
    expect(urlAboutAddress('https://shop.eth/', '[2606:4700::1111]')).toBe('https://[2606:4700::1111]/')
  })
})

