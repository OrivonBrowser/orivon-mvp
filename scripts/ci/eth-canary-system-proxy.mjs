/**
 * The setting of the eth canary (eth-canary.mjs) where Windows' or macOS's own manual proxy is a program on this
 * computer, on an open network. Linux has the proxy rows of the network canary (eth-canary-proxy.mjs) instead.
 */
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 3128
/** Hosts Orivon itself asks to open a `.eth` name: a system asks its proxy for much of its own. */
const OWN = /(?:publicnode\.com|chainsafe\.io|stakely\.io|blxrbdn\.com|quad9\.net|delegated-ipfs\.dev)$/
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const reg = (name, type, data) => ['reg', ['add', KEY, '/v', name, '/t', type, '/d', data, '/f']]
/** Every network service of a Mac that is not switched off, each run with `$1` as its name. */
const services = (command) => ['sudo', ['sh', '-c', `networksetup -listallnetworkservices | tail -n +2 | grep -v '^\\*' | while IFS= read -r s; do ${command}; done`]]

/** The commands that set the system's manual proxy to 127.0.0.1, and those that take it away again. */
export function systemProxyCommands (platform) {
  if (platform === 'win32') {
    // Windows keeps a second copy of the setting under `Connections`, which clearing the values leaves standing: a
    // later load would read a proxy that is gone. So that key is saved first and put back.
    const saved = join(tmpdir(), 'eth-canary-connections.reg')
    return {
      set: [['reg', ['export', `${KEY}\\Connections`, saved, '/y']], reg('ProxyServer', 'REG_SZ', `127.0.0.1:${PORT}`), reg('ProxyEnable', 'REG_DWORD', '1')],
      restore: [reg('ProxyEnable', 'REG_DWORD', '0'), ['reg', ['delete', KEY, '/v', 'ProxyServer', '/f']], ['reg', ['import', saved]]]
    }
  }
  if (platform === 'darwin') {
    return {
      set: [services(`networksetup -setwebproxy "$s" 127.0.0.1 ${PORT}; networksetup -setsecurewebproxy "$s" 127.0.0.1 ${PORT}`)],
      restore: [services('networksetup -setwebproxystate "$s" off; networksetup -setsecurewebproxystate "$s" off')]
    }
  }
  return { set: [], restore: [] }
}

/** Starts the proxy as a program of its own: the caller blocks while the spec runs. `auth`: it asks for a username and password. */
export function startLocalProxy (log, auth = false) {
  const config = { listen: '127.0.0.1', port: PORT, socksPort: 0, scriptPort: 0, auth, log }
  const child = spawn(process.execPath, ['scripts/ci/eth-canary-proxy-server.mjs', JSON.stringify(config)], { stdio: 'ignore' })
  return () => { child.kill() }
}

/** What is wrong with a row by the proxy's own log; `undefined` says Orivon used it and asked it for no `.eth` name. */
export function localProxyFault (log) {
  const asked = log.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line))
  const names = [...new Set(asked.filter(({ host }) => /\.eth\.?$/i.test(host)).map(({ host }) => host))]
  if (names.length > 0) return `the proxy was asked for ${names.join(', ')}`
  return asked.some(({ host }) => OWN.test(host)) ? undefined : 'the proxy was asked for none of Orivon\'s servers: the system\'s setting was not read'
}

export function readLocalProxyFault (log) {
  try { return localProxyFault(readFileSync(log, 'utf8')) } catch { return localProxyFault('') }
}

/** Whether the system says the proxy is set, as it reads it back. */
export function systemProxySet (platform) {
  const [file, args] = platform === 'win32' ? ['reg', ['query', KEY, '/v', 'ProxyServer']] : ['scutil', ['--proxy']]
  return String(spawnSync(file, args, { encoding: 'utf8' }).stdout).includes(platform === 'win32' ? `127.0.0.1:${PORT}` : `HTTPSPort : ${PORT}`)
}
