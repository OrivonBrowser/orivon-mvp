import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { connect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROWS, notApplied, rowRed, ruleset, verdict } from '../eth-canary-network.mjs'
import { PROXY, PROXY_ROWS, directEntries, gnomeKeyfile, proxyEnvironment, proxySaid } from '../eth-canary-proxy.mjs'
import { scriptText, startProxy } from '../eth-canary-proxy-server.mjs'
import { localProxyFault, systemProxyCommands } from '../eth-canary-system-proxy.mjs'
import { parseGnomeSettings } from '../../../src/main/route/proxy-mirror/read-gnome.js'

describe('the eth canary\'s proxy rows', () => {
  it('are among the rows, each with what the computer says its proxy is', () => {
    expect(ROWS.filter((row) => row.proxy !== undefined)).toEqual(PROXY_ROWS)
    expect(PROXY_ROWS.filter((row) => row.proxy.direct === true).map((row) => row.id)).toEqual(['proxy-http-open'])
  })

  it('records every new connection, and refuses them all unless direct ones work', () => {
    const rules = ruleset({ resolver: '192.0.2.53', proxy: {} })
    expect(rules).toContain('set direct {')
    expect(rules).toMatch(/update @direct.*\n.*tcp counter reject with tcp reset\n.*iifname "veth-eth" counter reject/)
    expect(ruleset({ resolver: '192.0.2.53', proxy: { direct: true } })).not.toContain('reject')
  })

  it('writes GNOME settings that Orivon reads as the row\'s proxy', () => {
    // As `gsettings list-recursively` would print the keyfile.
    const printed = (keyfile: string): string => {
      let schema = ''
      return keyfile.split('\n').flatMap((line) => {
        const head = /^\[system\/proxy\/?(.*)\]$/.exec(line)
        if (head !== null) { schema = head[1] === '' ? 'org.gnome.system.proxy' : `org.gnome.system.proxy.${head[1] as string}`; return [] }
        const pair = /^([a-z-]+)=(.*)$/.exec(line)
        return pair === null ? [] : [`${schema} ${pair[1] as string} ${pair[2] as string}`]
      }).join('\n')
    }
    expect(parseGnomeSettings(printed(gnomeKeyfile('http')))).toMatchObject({ kind: 'manual', proxyRules: `http=${PROXY.host}:${PROXY.port};https=${PROXY.host}:${PROXY.port}` })
    expect(parseGnomeSettings(printed(gnomeKeyfile('socks')))).toMatchObject({ kind: 'manual', proxyRules: `socks=socks5://${PROXY.host}:${PROXY.socksPort}` })
    expect(parseGnomeSettings(printed(gnomeKeyfile('script')))).toMatchObject({ kind: 'script' })
    expect(proxyEnvironment('environment', '/c').join(' ')).toContain(`https_proxy=http://${PROXY.host}:${PROXY.port}`)
    expect(proxyEnvironment('http', '/c')).toContain('XDG_CONFIG_HOME=/c')
  })

  const asked = [{ via: 'connect', host: 'a.example', port: 443, said: 'opened' }, { via: 'connect', host: 'b.example', port: 4001, said: 'refused' }]
  const round = [{ address: '192.0.2.9', protocol: 'udp', port: 443 }, { address: '192.0.2.53', protocol: 'udp', port: 53 }]

  it('says what went through and what tried to go round', () => {
    const said = proxySaid(asked, round, false)
    expect(said.note).toBe('proxy opened 1 (a.example:443); refused 1 (b.example:4001); tried to go round it, and was refused: 192.0.2.9 udp/443; plain DNS tried past it: 192.0.2.53')
    expect(said.leak ?? said.round).toBeUndefined()
  })

  it('fails a row for a .eth name at the proxy, known or not, or for a way round it where there is one', () => {
    const leaked = proxySaid([{ via: 'connect', host: 'vitalik.eth', port: 443, said: 'opened' }], [], false)
    expect(leaked.leak).toContain('vitalik.eth')
    const around = proxySaid(asked, round, true)
    expect(around.round).toContain('round the proxy')
    expect(rowRed({ id: 'x', known: 'why' }, { attempt: { ok: true, ms: 1, title: 'x', words: '' }, proxy: around })).toBe(false)
    expect(proxySaid(asked, [], true).round).toBeUndefined()
    const check = [{ address: '9.9.9.9', protocol: 'tcp', port: 443 }]
    const quad9 = (address: string): string => address === '9.9.9.9' ? 'dns.quad9.net' : address
    expect(proxySaid(asked, check, true, quad9).round).toBeUndefined()
    expect(proxySaid(asked, check, true, quad9).note).toContain('secure DNS\'s own check sent past it: dns.quad9.net tcp/443')
    expect(proxySaid(asked, [...check, ...round], true, quad9).round).toContain('1 destinations')
    const outcome = { attempt: { ok: true, ms: 1, title: 'x', words: '' }, proxy: leaked }
    expect(verdict(outcome)).toBe('failed')
    expect(rowRed({ id: 'x', known: 'why' }, outcome)).toBe(true)
  })

  it('says a network or a setting that is not as asked, never a pass', () => {
    const row = { id: 'x', proxy: { system: 'http' } }
    const good = { proxied: 'HTTP/1.1 200', direct: 'ECONNREFUSED', lookup: 'ENOTFOUND', gnome: 'manual' }
    expect(notApplied(row, good)).toBeUndefined()
    expect(notApplied(row, { ...good, direct: 'connected' })).toContain('direct')
    expect(notApplied(row, { ...good, lookup: 'answered' })).toContain('DNS')
    expect(notApplied(row, { ...good, gnome: 'none' })).toContain('setting')
  })

  it('reads nft\'s set', () => {
    const json = JSON.stringify({ nftables: [{ metainfo: {} }, { set: { elem: [{ concat: ['192.0.2.1', 'tcp', 443] }, { elem: { val: { concat: ['192.0.2.2', 17, 53] } } }] } }] })
    expect(directEntries(json)).toEqual([{ address: '192.0.2.1', protocol: 'tcp', port: 443 }, { address: '192.0.2.2', protocol: 'udp', port: 53 }])
  })
})

describe('the canary\'s proxy', () => {
  const folder = mkdtempSync(join(tmpdir(), 'proxy-'))
  let origin: Server
  let to: number
  let proxy: Awaited<ReturnType<typeof startProxy>>

  beforeAll(async () => {
    origin = createServer((socket) => socket.on('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi'))).listen(0, '127.0.0.1')
    await once(origin, 'listening')
    to = (origin.address() as AddressInfo).port
    proxy = await startProxy({ listen: '127.0.0.1', port: 0, socksPort: 0, scriptPort: 0, connectPorts: [to], log: join(folder, 'log') })
  })
  afterAll(() => { proxy.stop(); origin.close(); rmSync(folder, { recursive: true, force: true }) })

  const open = async (port: number): Promise<Socket> => {
    const socket = connect({ host: '127.0.0.1', port })
    await once(socket, 'connect')
    return socket
  }
  const answer = async (socket: Socket, send: Buffer | string): Promise<Buffer> => {
    socket.write(send)
    return (await once(socket, 'data'))[0] as Buffer
  }

  it('opens a tunnel to an allowed port, and refuses another', async () => {
    const socket = await open(proxy.port)
    expect(String(await answer(socket, `CONNECT 127.0.0.1:${to} HTTP/1.1\r\n\r\n`))).toContain('200')
    expect(String(await answer(socket, 'GET / HTTP/1.1\r\n\r\n'))).toContain('hi')
    socket.destroy()
    const other = await open(proxy.port)
    expect(String(await answer(other, 'CONNECT b.example:4001 HTTP/1.1\r\n\r\n'))).toContain('403')
    other.destroy()
  })

  it('speaks SOCKS5 by name', async () => {
    const socket = await open(proxy.socksPort)
    expect([...await answer(socket, Buffer.from([5, 1, 0]))]).toEqual([5, 0])
    const name = Buffer.from('127.0.0.1')
    expect((await answer(socket, Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([to >> 8, to & 255])])))[1]).toBe(0)
    expect(String(await answer(socket, 'GET / HTTP/1.1\r\n\r\n'))).toContain('hi')
    socket.destroy()
  })

  it('serves the script and plain HTTP, and logs what it was asked for', async () => {
    const script = await (await fetch(`http://127.0.0.1:${proxy.scriptPort}/proxy.pac`)).text()
    expect(script).toBe(scriptText('127.0.0.1', proxy.port))
    const sent = request({ host: '127.0.0.1', port: proxy.port, path: `http://127.0.0.1:${to}/x` })
    sent.end()
    const [response] = await once(sent, 'response')
    expect((response as { statusCode: number }).statusCode).toBe(200)
    const log = readFileSync(join(folder, 'log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { via: string, said: string, port: number })
    expect(log.map((entry) => `${entry.via} ${entry.said}`)).toEqual(['connect opened', 'connect refused', 'socks opened', 'script served', 'http opened'])
  })
})

describe('the settings canary\'s system proxy', () => {
  it('sets and takes away the proxy on Windows and macOS only', () => {
    for (const platform of ['win32', 'darwin']) {
      expect(JSON.stringify(systemProxyCommands(platform).set)).toContain('3128')
      expect(systemProxyCommands(platform).restore.length).toBeGreaterThan(0)
    }
    expect(systemProxyCommands('linux')).toEqual({ set: [], restore: [] })
  })

  it('fails a row whose proxy was not used, or was asked for a .eth name', () => {
    expect(localProxyFault('')).toContain('none of')
    expect(localProxyFault('{"host":"gateway.icloud.com"}\n')).toContain('none of')
    expect(localProxyFault('{"host":"vitalik.eth"}\n')).toContain('vitalik.eth')
    expect(localProxyFault('{"host":"dns.quad9.net"}\n')).toBeUndefined()
  })
})
