import { describe, expect, it } from 'vitest'
import { CommandFailed } from '../run-readers.js'
import type { CommandRunner } from '../run-readers.js'
import { wpadSource } from '../discovery-sources.js'
import { BLOB_WITHOUT_252, RESOLV_CONF_STUB, SCUTIL_DNS_BARE, SCUTIL_DNS_JOINED, dhcpBlob, interfaceOptions, parametersValue, interfaceLeases } from './wpad-output.test-helpers.js'

const PARAMETERS = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters'
const hexOf = (data: string): string => dhcpBlob([{ option: 252, data }]).toString('hex').toUpperCase()

interface Registry {
  options?: string
  domain?: string
  dhcpDomain?: string
  /** `DhcpIPAddress` of the interfaces, `{guid}` to the address leased; the interfaces in `options` hold `10.0.0.5` unless said. */
  leases?: ReadonlyArray<{ readonly guid: string, readonly address: string }>
}

/** A `reg.exe` that answers as the registry of a computer holds it: exit code 1, as the program does, for a value that is not there. */
function registryRunner (registry: Registry, calls: Array<{ file: string, args: readonly string[] }> = []): CommandRunner {
  return async (file, args) => {
    calls.push({ file, args })
    const key = args[1] ?? ''
    const name = args[3]
    const leases = registry.leases ?? [...(registry.options ?? '').matchAll(/\\\{(\w+)\}/g)].map((found) => ({ guid: found[1] as string, address: UP }))
    const printed = key === `${PARAMETERS}\\Interfaces` && name === 'DhcpIPAddress' && args[4] === '/s' && leases.length > 0 ? interfaceLeases(leases)
      : key === `${PARAMETERS}\\Interfaces` && name === 'DhcpInterfaceOptions' && args[4] === '/s' ? registry.options
      : key === PARAMETERS && name === 'Domain' ? registry.domain
        : key === PARAMETERS && name === 'DhcpDomain' ? registry.dhcpDomain : undefined
    if (printed === undefined) throw new CommandFailed(1)
    return printed
  }
}

const UP = '10.0.0.5'
/** The computer's addresses, those of the interfaces that are up. */
const addresses = (): readonly string[] => ['127.0.0.1', UP]

const never: CommandRunner = async () => { throw new Error('no program is started on this system') }

describe('on Windows, where a proxy script is looked for', () => {
  it('is the address DHCP gave, then wpad under the domain of the computer and the domain DHCP gave, each with its parents', async () => {
    const registry: Registry = {
      options: interfaceOptions([{ guid: 'a', hex: BLOB_WITHOUT_252 }, { guid: 'b', hex: hexOf('http://proxy.corp.example.com/pac\0') }]),
      domain: parametersValue('Domain', 'dept.corp.example.com'),
      dhcpDomain: parametersValue('DhcpDomain', 'lan')
    }
    expect(await wpadSource('win32', { addresses, run: registryRunner(registry), systemRoot: 'C:\\Windows' })()).toEqual([
      'http://proxy.corp.example.com/pac',
      'http://wpad.dept.corp.example.com/wpad.dat', 'http://wpad.corp.example.com/wpad.dat', 'http://wpad.example.com/wpad.dat',
      'http://wpad.lan/wpad.dat'
    ])
  })

  it('asks the program under the system folder, four times, for these values and no others', async () => {
    const calls: Array<{ file: string, args: readonly string[] }> = []
    await wpadSource('win32', { addresses, run: registryRunner({}, calls), systemRoot: 'D:\\Win' })()
    expect(calls.map((call) => call.file)).toEqual(Array<string>(4).fill('D:\\Win\\System32\\reg.exe'))
    expect(calls.map((call) => call.args.join(' ')).sort()).toEqual([
      `query ${PARAMETERS} /v DhcpDomain`,
      `query ${PARAMETERS} /v Domain`,
      `query ${PARAMETERS}\\Interfaces /v DhcpIPAddress /s`,
      `query ${PARAMETERS}\\Interfaces /v DhcpInterfaceOptions /s`
    ])
  })

  it('is none on a computer with no DHCP answer and no domain', async () => {
    expect(await wpadSource('win32', { addresses, run: registryRunner({ options: interfaceOptions([{ guid: 'a', hex: BLOB_WITHOUT_252 }]) }) })()).toEqual([])
  })

  it('asks only the interfaces that are up: the lease a network left behind on another one gives no address', async () => {
    const registry: Registry = {
      options: interfaceOptions([{ guid: 'a', hex: hexOf('http://old.example.com/pac') }, { guid: 'b', hex: hexOf('http://now.example.com/pac') }]),
      leases: [{ guid: 'a', address: '192.168.7.20' }, { guid: 'b', address: UP }]
    }
    expect(await wpadSource('win32', { addresses, run: registryRunner(registry) })()).toEqual(['http://now.example.com/pac'])
    expect(await wpadSource('win32', { addresses, run: registryRunner({ ...registry, leases: [] }) })()).toEqual([])
  })

  it('is what the other queries gave when one fails or takes too long', async () => {
    const run: CommandRunner = async (file, args) => {
      if (args.includes('DhcpInterfaceOptions')) throw new CommandFailed(undefined)
      return await registryRunner({ domain: parametersValue('Domain', 'corp.example.com') })(file, args)
    }
    expect(await wpadSource('win32', { addresses, run })()).toEqual(['http://wpad.corp.example.com/wpad.dat', 'http://wpad.example.com/wpad.dat'])
    expect(await wpadSource('win32', { addresses, run: never })()).toEqual([])
  })
})

describe('on macOS, where a proxy script is looked for', () => {
  it('is wpad under the search domain of the default resolver, with no parent tried', async () => {
    const calls: Array<{ file: string, args: readonly string[] }> = []
    const run: CommandRunner = async (file, args) => { calls.push({ file, args }); return SCUTIL_DNS_JOINED }
    expect(await wpadSource('darwin', { run })()).toEqual(['http://wpad.corp.example.com/wpad.dat'])
    expect(calls).toEqual([{ file: '/usr/sbin/scutil', args: ['--dns'] }])
  })

  it('is none where the network has no domain, or the program fails', async () => {
    expect(await wpadSource('darwin', { run: async () => SCUTIL_DNS_BARE })()).toEqual([])
    expect(await wpadSource('darwin', { run: never })()).toEqual([])
  })
})

describe('on Linux, where a proxy script is looked for', () => {
  it('is wpad under each search domain of /etc/resolv.conf, with no parent tried', async () => {
    const paths: string[] = []
    const read = async (path: string): Promise<string | undefined> => { paths.push(path); return RESOLV_CONF_STUB.replace('search corp.example.com', 'search dept.corp.example.com lab.example.net') }
    expect(await wpadSource('linux', { read, environment: {} })()).toEqual(['http://wpad.dept.corp.example.com/wpad.dat', 'http://wpad.lab.example.net/wpad.dat'])
    expect(paths).toEqual(['/etc/resolv.conf'])
  })

  it('is wpad under the domains of LOCALDOMAIN instead, which the resolver takes in place of the file, when it names some', async () => {
    const paths: string[] = []
    const read = async (path: string): Promise<string | undefined> => { paths.push(path); return 'search corp.example.com\n' }
    expect(await wpadSource('linux', { read, environment: { LOCALDOMAIN: 'lab.example.net dept.example.net' } })()).toEqual(['http://wpad.lab.example.net/wpad.dat', 'http://wpad.dept.example.net/wpad.dat'])
    expect(paths).toEqual([])
    expect(await wpadSource('linux', { read, environment: { LOCALDOMAIN: ' ' } })()).toEqual(['http://wpad.corp.example.com/wpad.dat'])
  })

  it('is none where the file is not there, cannot be read, or names no domain', async () => {
    expect(await wpadSource('linux', { read: async () => undefined, environment: {} })()).toEqual([])
    expect(await wpadSource('linux', { read: async () => { throw new Error('too large') }, environment: {} })()).toEqual([])
    expect(await wpadSource('linux', { read: async () => 'nameserver 10.0.0.1\n', environment: {} })()).toEqual([])
  })

  it('is read from resolv.conf on any other system that is not Windows or macOS', async () => {
    expect(await wpadSource('freebsd', { read: async () => 'domain corp.example.com\n', environment: {} })()).toEqual(['http://wpad.corp.example.com/wpad.dat'])
  })
})
