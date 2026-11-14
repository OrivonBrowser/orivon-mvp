import { describe, expect, it } from 'vitest'
import { dhcpOptionText, dhcpScriptAddresses, registryText } from '../read-wpad-windows.js'
import { BLOB_WITHOUT_252, dhcpBlob, interfaceOptions, parametersValue } from './wpad-output.test-helpers.js'

const ADDRESS = 'http://wpad.corp.example.com/wpad.dat'
const hexOf = (blob: Buffer): string => blob.toString('hex').toUpperCase()

describe('option 252 of a DhcpInterfaceOptions value', () => {
  it('is empty in the value a client kept when the server did not answer it', () => {
    expect(dhcpOptionText(Buffer.from(BLOB_WITHOUT_252, 'hex'))).toBeUndefined()
  })

  it('is the address the server gave, whatever else the value holds', () => {
    const answered = dhcpBlob([{ option: 1, data: Buffer.from([255, 255, 255, 0]) }, { option: 252, data: ADDRESS }, { option: 53, data: Buffer.from([5]) }])
    expect(dhcpOptionText(answered)).toBe(ADDRESS)
  })

  it('is the address of the first answered record when the client kept an empty one before it', () => {
    expect(dhcpOptionText(dhcpBlob([{ option: 252 }, { option: 252, data: ADDRESS }]))).toBe(ADDRESS)
    expect(dhcpOptionText(Buffer.concat([Buffer.from(BLOB_WITHOUT_252, 'hex'), dhcpBlob([{ option: 252, data: ADDRESS }])]))).toBe(ADDRESS)
  })

  it.each([
    ['one that ends at its own length', 'http://wpad/wpad.dat', 'http://wpad/wpad.dat'],
    ['one padded to the word with zeros', 'http://w/wpad.dat', 'http://w/wpad.dat'],
    ['one that counts its terminating zero', 'http://wpad/wpad.dat\0', 'http://wpad/wpad.dat'],
    ['one that stops at the first zero', 'http://wpad/wpad.dat\0http://other/wpad.dat\0', 'http://wpad/wpad.dat'],
    ['one that ends in a newline', 'http://wpad/wpad.dat\n', 'http://wpad/wpad.dat'],
    ['one with white space around it', '  http://wpad/wpad.dat \r\n', 'http://wpad/wpad.dat']
  ])('is read as Chromium reads the string a DHCP server gave: %s', (_name, data, expected) => {
    expect(dhcpOptionText(dhcpBlob([{ option: 252, data }]))).toBe(expected)
  })

  it.each([
    ['holding a space', 'http://wpad/a b'],
    ['holding a control character', 'http://wpad/\u0001x'],
    ['holding a byte outside ASCII', 'http://wpad/é'],
    ['empty after the zero', '\0http://wpad/wpad.dat']
  ])('is not an address when it is %s', (_name, data) => {
    expect(dhcpOptionText(dhcpBlob([{ option: 252, data }]))).toBeUndefined()
  })

  it('is not taken from a vendor-specific record', () => {
    expect(dhcpOptionText(dhcpBlob([{ option: 252, data: ADDRESS, vendor: 1 }]))).toBeUndefined()
  })

  it('is not read from a value that is cut short', () => {
    const whole = dhcpBlob([{ option: 1, data: Buffer.from([255, 255, 255, 0]) }, { option: 252, data: ADDRESS }])
    expect(dhcpOptionText(whole.subarray(0, whole.length - 8))).toBeUndefined()
    expect(dhcpOptionText(whole.subarray(0, 30))).toBeUndefined()
    expect(dhcpOptionText(Buffer.alloc(0))).toBeUndefined()
  })

  it('is not read from a record that claims more data than the value holds', () => {
    const claims = dhcpBlob([{ option: 252, data: ADDRESS }])
    claims.writeUInt32LE(0xffff_fff0, 8)
    expect(dhcpOptionText(claims)).toBeUndefined()
  })

  it('is read from a last record whose padding the value leaves out', () => {
    const whole = dhcpBlob([{ option: 252, data: 'http://w/wpad.dat' }])
    expect(dhcpOptionText(whole.subarray(0, 20 + 'http://w/wpad.dat'.length))).toBe('http://w/wpad.dat')
  })
})

describe('the addresses DHCP gave, from what `reg query` printed for every interface', () => {
  const guid = (n: number): string => `0000000${String(n)}-1111-2222-3333-444444444444`

  it('are none where no interface has a value, or the query printed nothing', () => {
    expect(dhcpScriptAddresses(undefined)).toEqual([])
    expect(dhcpScriptAddresses('')).toEqual([])
    expect(dhcpScriptAddresses(interfaceOptions([{ guid: guid(1), hex: BLOB_WITHOUT_252 }]))).toEqual([])
  })

  it('are the addresses of the interfaces that have one, in the order printed', () => {
    const output = interfaceOptions([
      { guid: guid(1), hex: BLOB_WITHOUT_252 },
      { guid: guid(2), hex: hexOf(dhcpBlob([{ option: 252, data: 'http://wpad.one.test/wpad.dat\0' }])) },
      { guid: guid(3), hex: hexOf(dhcpBlob([{ option: 252, data: 'http://wpad.two.test/wpad.dat\0' }])) }
    ])
    expect(dhcpScriptAddresses(output)).toEqual(['http://wpad.one.test/wpad.dat', 'http://wpad.two.test/wpad.dat'])
  })

  it('skip a value that is not hexadecimal, not binary, or larger than any real one', () => {
    const good = hexOf(dhcpBlob([{ option: 252, data: ADDRESS }]))
    const lines = ['', 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{a}', '    DhcpInterfaceOptions    REG_BINARY    ZZ',
      '', 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{b}', `    DhcpInterfaceOptions    REG_SZ    ${good}`,
      '', 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{c}', `    DhcpInterfaceOptions    REG_BINARY    ${'00'.repeat(70_000)}`,
      '', 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{d}', `    DhcpInterfaceOptions    REG_BINARY    ${good}`, '']
    expect(dhcpScriptAddresses(lines.join('\r\n'))).toEqual([ADDRESS])
  })

  it('are read from output with line feeds alone as well', () => {
    expect(dhcpScriptAddresses(interfaceOptions([{ guid: guid(1), hex: hexOf(dhcpBlob([{ option: 252, data: ADDRESS }])) }]).replace(/\r/g, ''))).toEqual([ADDRESS])
  })
})

describe('a text value `reg query` printed', () => {
  it('is its data, trimmed', () => {
    expect(registryText(parametersValue('Domain', 'corp.example.com'), 'Domain')).toBe('corp.example.com')
    expect(registryText(parametersValue('DhcpDomain', ' lan '), 'DhcpDomain')).toBe('lan')
    expect(registryText(parametersValue('domain', 'corp.example.com'), 'Domain')).toBe('corp.example.com')
  })

  it('is nothing when the value is empty, another one, not text, or not there', () => {
    expect(registryText(parametersValue('Domain', ''), 'Domain')).toBeUndefined()
    expect(registryText(parametersValue('NV Domain', 'corp.example.com'), 'Domain')).toBeUndefined()
    expect(registryText(parametersValue('Domain', 'a').replace('REG_SZ', 'REG_DWORD'), 'Domain')).toBeUndefined()
    expect(registryText(parametersValue('Domain', 'a\u0001b'), 'Domain')).toBeUndefined()
    expect(registryText(undefined, 'Domain')).toBeUndefined()
    expect(registryText('', 'Domain')).toBeUndefined()
  })
})
