// Reads what the computer says about where a proxy script is found automatically, and turns it into the addresses to try (`wpad-candidates.ts`):
// the DHCP options and DNS domain in the Windows registry, `scutil --dns` on macOS, `LOCALDOMAIN` or `/etc/resolv.conf` elsewhere. Tied to the operating system:
// it starts `reg.exe` and `scutil` (`execFile`, no shell) and opens a file. A read that fails gives nothing, since a search is a guess.

import { networkInterfaces } from 'node:os'
import { parseLocalDomain, parseResolvConf, parseScutilDns } from './read-wpad-dns.js'
import { dhcpScriptAddresses, interfacesUp, registryText } from './read-wpad-windows.js'
import { nodeFileSystem } from './read-kde-files.js'
import { registryQuery, regExe, runCommand } from './run-readers.js'
import type { CommandRunner } from './run-readers.js'
import { wpadCandidates } from './wpad-candidates.js'

/** The addresses to fetch, in the order Chromium would try them; empty where there are none or nothing could be read. Never rejects. */
export type WpadSource = () => Promise<readonly string[]>

export interface WpadIo {
  readonly run?: CommandRunner
  /** The text of the file, or undefined where it is not there; may reject. */
  readonly read?: (path: string) => Promise<string | undefined>
  readonly systemRoot?: string | undefined
  /** Where `LOCALDOMAIN` is read; the process's own environment by default. */
  readonly environment?: Readonly<Record<string, string | undefined>>
  /** The addresses the computer holds now, those of the interfaces that are up. */
  readonly addresses?: () => readonly string[]
}

const heldAddresses = (): readonly string[] => Object.values(networkInterfaces()).flatMap((each) => each?.map((one) => one.address) ?? [])

const TCPIP = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters'

/** Where a computer running `platform` is asked for its DHCP options and DNS domain. */
export function wpadSource (platform: string, io: WpadIo = {}): WpadSource {
  const run = io.run ?? runCommand
  const read = io.read ?? nodeFileSystem.read
  const quietly = async (query: Promise<string | undefined>): Promise<string | undefined> => await query.catch(() => undefined)
  if (platform === 'win32') {
    const reg = regExe('systemRoot' in io ? io.systemRoot : process.env['SystemRoot'])
    return async () => {
      const [options, leases, domain, dhcpDomain] = await Promise.all([
        quietly(registryQuery(run, reg, `${TCPIP}\\Interfaces`, 'DhcpInterfaceOptions', true)),
        quietly(registryQuery(run, reg, `${TCPIP}\\Interfaces`, 'DhcpIPAddress', true)),
        quietly(registryQuery(run, reg, TCPIP, 'Domain')),
        quietly(registryQuery(run, reg, TCPIP, 'DhcpDomain'))
      ])
      const domains = [registryText(domain, 'Domain'), registryText(dhcpDomain, 'DhcpDomain')].filter((one): one is string => one !== undefined)
      return wpadCandidates({ dhcp: dhcpScriptAddresses(options, interfacesUp(leases, (io.addresses ?? heldAddresses)())), domains, devolve: true })
    }
  }
  if (platform === 'darwin') {
    return async () => wpadCandidates({ dhcp: [], domains: parseScutilDns(await run('/usr/sbin/scutil', ['--dns']).catch(() => '')), devolve: false })
  }
  return async () => {
    const own = parseLocalDomain((io.environment ?? process.env)['LOCALDOMAIN'])
    const domains = own.length > 0 ? own : parseResolvConf(await read('/etc/resolv.conf').catch(() => undefined) ?? '')
    return wpadCandidates({ dhcp: [], domains, devolve: false })
  }
}
