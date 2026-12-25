import { describe, expect, it } from 'vitest'
import { defaultGateway, gatewayFromProcRoute, gatewayFromRouteGet, gatewayFromRoutePrint, windowsRouteProgram } from '../default-gateway.js'
import { addressBeside, isLanAddress, isPublicInternetAddress } from '../lan.js'

const PROC = [
  'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
  'wlp2s0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0',
  'docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
  'eth0\t00000000\t010AA8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0',
  'wlp2s0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0'
].join('\n')

const PRINT = [
  'IPv4 Route Table',
  '===========================================================================',
  'Active Routes:',
  'Network Destination        Netmask          Gateway       Interface  Metric',
  '          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.17     55',
  '          0.0.0.0          0.0.0.0      192.168.50.1    192.168.50.4     25',
  '        127.0.0.0        255.0.0.0         On-link         127.0.0.1    331'
].join('\r\n')

describe('the default gateway', () => {
  it('is the gateway of the default route with the lowest metric in the Linux table', () => {
    expect(gatewayFromProcRoute(PROC)).toBe('192.168.10.1')
    expect(gatewayFromProcRoute('Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\n')).toBeUndefined()
  })

  it('ignores a default route that is down, one with no gateway flag and a gateway that is not eight hexadecimal digits', () => {
    expect(gatewayFromProcRoute('h\neth0\t00000000\t0101A8C0\t0001\t0\t0\t100\t00000000')).toBeUndefined()
    expect(gatewayFromProcRoute('h\neth0\t00000000\tzzzzzzzz\t0003\t0\t0\t100\t00000000')).toBeUndefined()
  })

  it('is read from macOS route output', () => {
    expect(gatewayFromRouteGet('   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.1.254\n  interface: en0\n')).toBe('192.168.1.254')
    expect(gatewayFromRouteGet('   gateway: fe80::1%en0')).toBeUndefined()
    expect(gatewayFromRouteGet('')).toBeUndefined()
  })

  it('is read from Windows route output, the lowest metric first, and not from the on-link rows', () => {
    expect(gatewayFromRoutePrint(PRINT)).toBe('192.168.50.1')
    expect(gatewayFromRoutePrint('Network Destination\r\n 0.0.0.0 0.0.0.0 On-link 192.168.1.17 281')).toBeUndefined()
  })

  it('runs Windows\'s routing program by its full path, never by name alone', () => {
    expect(windowsRouteProgram({ SystemRoot: 'D:\\Windows' })).toBe('D:\\Windows\\System32\\ROUTE.EXE')
    expect(windowsRouteProgram({})).toBe('C:\\Windows\\System32\\ROUTE.EXE')
  })

  it('answers nothing for a system it does not know', async () => {
    expect(await defaultGateway('freebsd' as NodeJS.Platform)).toBeUndefined()
  })
})

describe('the local network', () => {
  it.each(['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.0.1'])('counts %s as a router address', (address) => { expect(isLanAddress(address)).toBe(true) })
  it.each(['172.15.0.1', '172.32.0.1', '100.64.0.1', '169.254.1.1', '127.0.0.1', '8.8.8.8', '192.169.0.1', '::1', 'fe80::1', '1.2.3', '300.1.1.1', 'router.local'])('does not count %s as a router address', (address) => { expect(isLanAddress(address)).toBe(false) })

  it.each(['93.184.216.34', '8.8.8.8'])('counts %s as the open internet', (address) => { expect(isPublicInternetAddress(address)).toBe(true) })
  it.each(['10.0.0.1', '100.64.0.1', '100.127.255.255', '169.254.1.1', '127.0.0.1', '0.0.0.0', '192.0.2.5', '2001:db8::1', 'example.com'])('does not count %s as the open internet', (address) => { expect(isPublicInternetAddress(address)).toBe(false) })

  it('picks this computer\'s address on the subnet of the router', () => {
    const interfaces = {
      lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true, mac: '', cidr: null }],
      eth0: [{ address: '10.0.0.5', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }],
      wlan0: [{ address: '192.168.1.17', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }]
    } as unknown as Parameters<typeof addressBeside>[1]
    expect(addressBeside('192.168.1.1', interfaces)).toBe('192.168.1.17')
    expect(addressBeside('10.0.0.1', interfaces)).toBe('10.0.0.5')
    expect(addressBeside('192.168.9.1', interfaces)).toBeUndefined()
    expect(addressBeside('not an address', interfaces)).toBeUndefined()
  })
})
