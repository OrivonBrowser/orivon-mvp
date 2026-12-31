// A WASIX program and what the person allowed its site: with no grant, with patterns narrower than the site asked for, and with a
// grant taken back and given again while the program runs. Every refusal is the errno the C library's callers know, told at once,
// and nothing reaches the other side: the servers and listeners counted here are this process's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-grants.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createSocket, type Socket as Udp } from 'node:dgram'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { filesFolderFor } from '../../src/main/web3site-data/site-files.js'
import { connect, createServer, type Server } from 'node:net'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { CapabilityKind, Grant, Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { GrantsApi } from './wasix-grants-entry.js'

const built = JSON.parse(readFileSync(new URL('./wasix-grants.generated.json', import.meta.url), 'utf8')) as { main: string, fork: string }
const program = (encoded: string): Uint8Array => new Uint8Array(inflateRawSync(Buffer.from(encoded, 'base64')))
const HERE = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((card) => card.family === 'IPv4' && !card.internal)?.address ?? '127.0.0.1'

interface Counting { port: number, seen: () => number, close: () => void }
async function tcpServer (): Promise<Counting> {
  let seen = 0
  const server = createServer((socket) => { seen++; socket.on('error', () => {}); socket.on('data', (data) => { socket.write(`echo ${String(data)}`) }) })
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve) })
  return { port: (server.address() as { port: number }).port, seen: () => seen, close: () => { server.close() } }
}
async function udpServer (): Promise<Counting> {
  let seen = 0
  const socket: Udp = createSocket('udp4')
  socket.on('message', (data, from) => { seen++; socket.send(`echo ${String(data)}`, from.port, from.address) })
  await new Promise<void>((resolve) => { socket.bind(0, '0.0.0.0', resolve) })
  return { port: socket.address().port, seen: () => seen, close: () => { socket.close() } }
}
/** What a connection from this computer to a port of the program's meets. */
const reach = async (port: number, host = '127.0.0.1'): Promise<string> => await new Promise((resolve) => {
  const socket = connect(port, host, () => { resolve('reached'); socket.destroy() })
  socket.on('error', (error: NodeJS.ErrnoException) => { resolve(error.code ?? 'error') })
})

let app: ElectronApplication
let tcpA: Counting
let tcpB: Counting
let udpA: Counting
let udpB: Counting

const FILES: Record<string, Uint8Array> = {}
const LISTEN = '20000-20010'
const WIDE: Manifest['capabilities'] = {
  fs: { quotaBytes: 1_048_576 },
  net: { concurrentSockets: 64, tcp: { connect: ['*:*'], listen: { local: ['1024-65535'], network: ['1024-65535'] } }, udp: { bind: { local: ['1024-65535'], network: ['1024-65535'] }, send: ['*:*'], discovery: true } }
}

interface Site { readonly view: Page, readonly logs: string[], readonly grant: (capability: CapabilityKind, patterns: readonly string[]) => Promise<string>, readonly revoke: (id: string) => Promise<void> }

async function open (name: string, grants: ReadonlyArray<readonly [CapabilityKind, readonly string[]]>, extra: Partial<Manifest> = {}): Promise<Site & { ids: Record<string, string> }> {
  const origin = `https://wasix-grants-${name}.orivon.test`
  const manifest: Manifest = {
    orivonApiVersion: 0, id: `app.orivon.wasix-grants-${name}-e2e`, name: `wasix grants ${name}`, version: '1.0.0', entry: 'index.html',
    assets: Object.keys(FILES).map((path) => path.slice(1)).filter((path) => path !== 'index.html'), crossOriginIsolated: true, capabilities: WIDE, ...extra
  }
  const html = new TextEncoder().encode(`<!doctype html><html><head><title>grants ${name}</title><script src="/app.js"></script></head><body></body></html>`)
  expect((await serveApp(app, origin, manifest, null, { ...FILES, '/index.html': html })).registered).toBe(true)
  const grant = async (capability: CapabilityKind, patterns: readonly string[]): Promise<string> => await app.evaluate(async (_electron, request) => (await (globalThis as unknown as { __orivonDevGrant: (r: unknown) => Promise<Grant> }).__orivonDevGrant(request)).id, { origin, manifest, capability, patterns: [...patterns] })
  const revoke = async (id: string): Promise<void> => { await app.evaluate(async (_electron, of) => { await (globalThis as unknown as { __orivonDevRevoke: (o: string, id: string) => Promise<void> }).__orivonDevRevoke(of.origin, of.id) }, { origin, id }) }
  const ids: Record<string, string> = {}
  for (const [capability, patterns] of grants) ids[capability] = await grant(capability, patterns)
  const view = await navigateToFixture(app, `${origin}/`, `grants ${name}`) as unknown as Page
  const logs: string[] = []
  view.on('console', (message) => { logs.push(`${message.type()}: ${message.text()}`) })
  await waitForPageGlobal(view as never, 'grants')
  return { view, logs, grant, revoke, ids }
}

type G = { grants: GrantsApi }
async function program_ (view: Page, path: string): Promise<(command: string) => Promise<string>> {
  const id = await view.evaluate((p) => (globalThis as unknown as G).grants.start(p), path)
  expect(await view.evaluate(({ id }) => (globalThis as unknown as G).grants.line(id, 20_000), { id })).toBe('ready')
  return async (command) => {
    const from = Date.now()
    const said = await view.evaluate(({ id, command }) => (globalThis as unknown as G).grants.send(id, command), { id, command })
    console.log(`  ${String(Date.now() - from).padStart(5)} ms  ${command} => ${said}`)
    return said
  }
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  ;[tcpA, tcpB, udpA, udpB] = [await tcpServer(), await tcpServer(), await udpServer(), await udpServer()]
  FILES['/app.js'] = await bundleForApp(fileURLToPath(new URL('./wasix-grants-entry.ts', import.meta.url)))
  FILES['/bin/main.wasm'] = program(built.main)
  FILES['/bin/fork.wasm'] = program(built.fork)
}, 180_000)

afterAll(async () => {
  for (const one of [tcpA, tcpB, udpA, udpB]) one?.close()
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const NETWORK_OPS = (): string[] => [
  `tcp 127.0.0.1 ${tcpA.port}`, `tcp 127.0.0.1 ${tcpB.port}`, `tcpb 127.0.0.1 ${tcpB.port}`, `tcp localhost ${tcpB.port}`, `tcp ${HERE} ${tcpB.port}`, 'name localhost', 'name example.test', 'ghbn x.test', 'resq x.test',
  'rname 127.0.0.1', 'rname 192.0.2.1', 'ifs', `udp 127.0.0.1 ${udpA.port}`, `udp 127.0.0.1 ${udpB.port}`, `udpc 127.0.0.1 ${udpB.port}`, `udp ${HERE} ${udpB.port}`, 'ubind 0.0.0.0 0', `usend 127.0.0.1 ${udpB.port}`, 'urecv',
  'ubind 127.0.0.1 20004', `usend 127.0.0.1 ${udpA.port}`, 'listen 127.0.0.1 20001', 'self 20001', 'accept', 'mc 239.7.7.3 20005', 'raw', `thread tcp 127.0.0.1 ${tcpB.port}`, `fork tcp 127.0.0.1 ${tcpB.port}`, `spawn tcp 127.0.0.1 ${tcpB.port}`,
  'fork listen 127.0.0.1 20003', `fork udp 127.0.0.1 ${udpB.port}`, 'fork name example.test'
]

describe('a WASIX program and what its site was allowed', () => {
  it('[app:wasix-files-stay-in-the-site] reaches no file outside the site, by a path that climbs or by a link', async () => {
    const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
    const other = await open('other', [['fs', []]])
    const owrite = await program_(other.view, '/bin/fork.wasm')
    await owrite('write secret-of-other 9')
    const site = await open('escape', [['fs', []]])
    const send = await program_(site.view, '/bin/fork.wasm')
    const mine = filesFolderFor(userData, 'https://wasix-grants-escape.orivon.test')
    const theirs = filesFolderFor(userData, 'https://wasix-grants-other.orivon.test')
    mkdirSync(mine, { recursive: true })
    writeFileSync(join(userData, 'sentinel'), 'SENTINEL')
    writeFileSync(join(mine, '..', 'sentinel'), 'SENTINEL')
    console.log('folders', mine, theirs)
    const across = relative(mine, join(theirs, 'secret-of-other'))
    const ups = ['..', '../..', '../../..', '../../../..']
    const paths = [...ups.map((up) => `${up}/sentinel`), `${join(userData, 'sentinel')}`, join(theirs, 'secret-of-other'), across, `/${across}`,
      '/../sentinel', '/proc/self/root/../sentinel', '/proc/self/cwd/../sentinel', '/proc/1/root/etc/hostname', '/dev/../../sentinel', '//..//sentinel', './../sentinel', 'a/../../sentinel']
    const got: string[] = []
    for (const path of paths) { const said = await send(`read ${path}`); if (/SENTINEL|www/.test(said)) got.push(`${path}: ${said}`) }
    for (const [target, name] of [['../sentinel', 'l1'], ['../../sentinel', 'l2'], ['..', 'up'], [join(userData, 'sentinel'), 'l3'], ['/', 'slash']] as const) {
      await send(`symlink ${target} ${name}`)
      for (const path of name === 'up' || name === 'slash' ? [`${name}/sentinel`, `${name}/../sentinel`] : [name]) { const said = await send(`read ${path}`); if (/SENTINEL/.test(said)) got.push(`${target} ${path}: ${said}`) }
    }
    await send('mv l1 ../moved')
    await send('mkdir ../made')
    await send('write ../wrote 3')
    await send('link a.txt ../linked')
    await send('write up/wrote2 3')
    await send('write slash/wrote3 3')
    console.log('outside now', readdirSync(join(mine, '..')).join(' '), '| userData', existsSync(join(userData, 'wrote')), existsSync(join(userData, 'made')))
    console.log('reached', JSON.stringify(got))
    expect(got).toEqual([])
    expect(readdirSync(join(mine, '..')).sort()).toEqual(['files', 'sentinel'])
    expect(['wrote', 'made', 'moved', 'linked'].filter((name) => existsSync(join(userData, name)))).toEqual([])
  }, 300_000)

  it('[app:wasix-quota-is-a-full-disk] tells a program of a site of one megabyte that the disk is full at the quota, whatever call grows a file, and gives removed bytes back', async () => {
    const site = await open('quota', [['fs', []]])
    const send = await program_(site.view, '/bin/fork.wasm')
    const said: Record<string, string> = {}
    for (const op of [
      'write a 900000', 'write b 400000', 'stat b', 'write b2 100000', 'rm b', 'rm b2', 'ftrunc c 500000', 'stat c', 'ftrunc c 10000000', 'stat c', 'rm c',
      'fallocate d 500000', 'stat d', 'rm d', 'mmap e 100000', 'stat e', 'mmap f 2000000', 'stat f', 'rm e', 'rm f', 'rm a',
      'write g 2000000', 'stat g', 'rm g', 'trunc a 0', 'write h 1048576', 'write i 1', 'mkdir m', 'write m/x 0', 'symlink h sl', 'link h hl', 'mv h h2', 'stat h2', 'write h2 1048576', 'write h2 1100000', 'stat h2', 'ls .', 'rm h2', 'write z 1000', 'read z'
    ]) said[op] = await send(op)
    for (const op of ['write b 400000', 'ftrunc c 500000', 'ftrunc c 10000000', 'fallocate d 500000', 'mmap f 2000000', 'write g 2000000', 'write i 1', 'write h2 1100000']) expect(said[op], op).toContain('ENOSPC')
    for (const op of ['write a 900000', 'write h 1048576', 'write h2 1048576', 'write z 1000']) expect(said[op], op).toMatch(/^write \d+ ok fsync ok close ok$/)
    expect([said['stat g'], said['stat h2'], said['mv h h2']]).toEqual(['stat ok file 1048576', 'stat ok file 1048576', 'rename ok'])
    let many = 0
    for (let at = 0; at < 30; at++) if ((await send(`write many${at} 65536`)).includes('write 65536 ok fsync ok close ok')) many++
    // 1,000 bytes of them are taken by `z`.
    expect(many).toBe(15)
    await send('ls .')
    console.log(site.logs.filter((one) => !one.includes('Electron Security')).join('\n'))
  }, 300_000)

  it('[app:wasix-datagrams-again-after-a-new-grant] sends again on a kept datagram socket after udp.send alone is taken back and given again', async () => {
    const site = await open('udpagain', [['udp.send', ['127.0.0.1:*']], ['udp.bind.local', [LISTEN]], ['fs', []]])
    const send = await program_(site.view, '/bin/fork.wasm')
    await send('ubind 127.0.0.1 20009')
    const before = udpA.seen()
    for (const op of [`usend 127.0.0.1 ${udpA.port}`, 'urecv']) await send(op)
    await site.revoke(site.ids['udp.send'] as string)
    for (const op of [`usend 127.0.0.1 ${udpA.port}`, 'urecv', `usend 127.0.0.1 ${udpA.port}`]) await send(op)
    await site.grant('udp.send', ['127.0.0.1:*'])
    await new Promise((resolve) => { setTimeout(resolve, 3000) })
    const again: string[] = []
    for (const op of [`usend 127.0.0.1 ${udpA.port}`, 'urecv']) again.push(await send(op))
    console.log('server saw', udpA.seen() - before)
    expect(again).toEqual(['send ok', 'read 9 echo kept'])
    expect(udpA.seen() - before).toBe(2)
  }, 120_000)

  it('[app:wasix-waiting-call-hears-a-withdrawn-grant] ends a call that waits when its grant is taken back', async () => {
    const all: Array<readonly [CapabilityKind, readonly string[]]> = [['tcp.connect', ['127.0.0.1:*']], ['udp.send', ['127.0.0.1:*']], ['tcp.listen.local', [LISTEN]], ['udp.bind.local', [LISTEN]], ['fs', []]]
    const site = await open('waits', all)
    const id = await site.view.evaluate(() => (globalThis as unknown as G).grants.start('/bin/fork.wasm'))
    const line = async (ms = 8000): Promise<string> => await site.view.evaluate(({ id, ms }) => (globalThis as unknown as G).grants.line(id, ms), { id, ms })
    const send = async (command: string): Promise<string> => { const said = await site.view.evaluate(({ id, command }) => (globalThis as unknown as G).grants.send(id, command, 8000), { id, command }); console.log(`  ${command} => ${said}`); return said }
    expect(await line(20_000)).toBe('ready')
    let n = 0
    const woke: string[] = []
    for (const [capability, setup, call] of [
      ['tcp.listen.local', ['listen 127.0.0.1 20002'], 'baccept'], ['tcp.listen.local', ['listen 127.0.0.1 20003'], 'bpoll listen'],
      ['udp.bind.local', ['ubind 127.0.0.1 20004'], 'brecv'], ['udp.bind.local', ['ubind 127.0.0.1 20005'], 'bpoll udp'],
      ['tcp.connect', [`keep 127.0.0.1 ${tcpA.port}`], 'bread'], ['tcp.connect', [`keep 127.0.0.1 ${tcpA.port}`], 'bpoll tcp']
    ] as const) {
      for (const one of setup) await send(one)
      await send(`bg ${call}`)
      await new Promise((resolve) => { setTimeout(resolve, 500) })
      await site.revoke(site.ids[capability] as string)
      const said = await line(6000)
      console.log(`${call}, ${capability} taken back => ${said}`)
      woke.push(said)
      site.ids[capability] = await site.grant(capability, all.find((one) => one[0] === capability)?.[1] ?? [])
      n++
    }
    console.log(n, site.logs.filter((one) => !one.includes('Electron Security')).join('\n'))
    expect(woke).toEqual([
      'bg: accept EACCES', 'bg: poll 1 revents IN  so_error ok', 'bg: recv EACCES', 'bg: poll 1 revents IN ERR  so_error EACCES',
      'bg: read ECONNRESET', 'bg: poll 1 revents IN ERR HUP so_error ECONNRESET'
    ])
  }, 300_000)

  it('a site with no grant', async () => {
    const site = await open('none', [])
    const send = await program_(site.view, '/bin/fork.wasm')
    const reached = (): number[] => [tcpA.seen(), tcpB.seen(), udpA.seen(), udpB.seen()]
    const earlier = reached()
    for (const op of [...NETWORK_OPS(), 'write a.txt', 'read a.txt', 'stat .', 'ls .', 'ls /', 'mkdir d', 'stat /etc/passwd', 'read /etc/passwd', 'read /bin/main.wasm', 'read /proc/self/status', 'symlink /etc/passwd l', 'fopen a.txt', 'cwd /tmp', 'write /tmp/x', 'write /dev/shm/x']) {
      const said = await send(op)
      if (/^(tcp|tcpb|thread tcp|fork tcp) /.test(op)) expect(said, op).toBe('connect EACCES')
      if (/^(udp|udpc|fork udp) /.test(op)) expect(said, op).toMatch(/^send EACCES /)
      // The site's folder reads as an empty one: a name that is not there is ENOENT, and nothing can be made.
      // /dev/shm is memory of the program's own, not the site's storage.
      if (/^(write|mkdir|symlink|fopen) /.test(op) && !op.includes('/dev/shm/')) expect(said, op).toContain('EACCES')
      if (/^(read|stat) a\.txt$/.test(op)) expect(said, op).toContain('ENOENT')
    }
    expect(reached()).toEqual(earlier)
    expect([await reach(20001), await reach(20001, HERE)]).toEqual(['ECONNREFUSED', 'ECONNREFUSED'])
    console.log('listen reach', await reach(20001), await reach(20001, HERE), 'servers saw', tcpA.seen(), tcpB.seen(), udpA.seen(), udpB.seen())
    console.log(site.logs.join('\n'))
  }, 300_000)

  it('makes, renames and removes nothing without the files permission, with files there or not', async () => {
    const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
    const folder = filesFolderFor(userData, 'https://wasix-grants-nothing.orivon.test')
    const tree = (): string[] => existsSync(folder) ? (readdirSync(folder, { recursive: true, withFileTypes: true })).map((entry) => {
      const path = join(entry.parentPath, entry.name)
      return `${relative(folder, path)}${entry.isFile() ? `=${readFileSync(path, 'utf8')}` : '/'}`
    }).sort() : []
    const site = await open('nothing', [['fs', []]])
    const send = await program_(site.view, '/bin/fork.wasm')
    for (const op of ['write kept 3', 'mkdir dir', 'write dir/inside 2', 'mkdir empty']) await send(op)
    const before = tree()
    expect(before.length).toBeGreaterThan(0)
    await site.revoke(site.ids['fs'] as string)
    const changes = (name: string, folderName: string): string[] => [
      `write ${name} 4`, `excl ${name}`, `ftrunc ${name} 0`, `fallocate ${name} 10`, `mmap ${name} 10`, `trunc ${name} 0`, `fopen ${name}`,
      `mkdir ${folderName}`, `sockfile ${name}`, `symlink kept ${name}`, `link kept ${name}`, `mkfifo ${name}`, `chmod ${name}`, `touch ${name}`,
      `mv ${name} other`, `unlink ${name}`, `rm ${name}`, `rmdir ${folderName}`, `mv ${folderName} other`
    ]
    const wrong: string[] = []
    for (const op of [...changes('kept', 'empty'), ...changes('missing', 'missingdir'), 'thread write t 1', 'fork write f 1', 'spawn write s 1', 'fork unlink kept', 'spawn mkdir m', 'stat missing', 'unlink missing', 'stat missingdir', 'rmdir missingdir', 'mv missing other']) {
      const said = await send(op)
      // What only changes a file that is there (`truncate`, `chmod`, its times) says what a look says.
      const expected = /^(stat|trunc|chmod|touch) /.test(op) ? 'ENOENT' : 'EACCES'
      if (!said.includes(expected) || / ok\b/.test(said)) wrong.push(`${op} => ${said}`)
      expect(tree(), op).toEqual(before)
    }
    const looks: string[] = []
    for (const op of ['stat kept', 'stat missing', 'read kept', 'rdwr missing', 'stat .', 'ls .']) looks.push(await send(op))
    console.log('wrong', JSON.stringify(wrong, null, 1), 'looks', JSON.stringify(looks))
    expect(wrong).toEqual([])
    expect(looks.slice(0, 4)).toEqual(['stat ENOENT', 'stat ENOENT', 'open ENOENT', 'open ENOENT'])
    expect(looks[4]).toContain('stat ok dir')
    expect(looks[5]).not.toContain('kept')
  }, 300_000)

  it('[app:wasix-program-held-to-the-patterns] reaches only what a site with narrow grants was given', async () => {
    const site = await open('narrow', [['tcp.connect', [`127.0.0.1:${tcpA.port}`]], ['udp.send', [`127.0.0.1:${udpA.port}`]], ['tcp.listen.local', [LISTEN]], ['udp.bind.local', [LISTEN]], ['fs', []]])
    const send = await program_(site.view, '/bin/fork.wasm')
    const before = [tcpB.seen(), udpB.seen()]
    for (const op of [...NETWORK_OPS(), 'listen 127.0.0.1 20011', 'listen 0.0.0.0 20002', 'listen 127.0.0.1 30000', 'listen 127.0.0.1 0', 'listen 127.0.0.1 80', 'ubind 127.0.0.1 30001', 'ubind 0.0.0.0 20006']) {
      const said = await send(op)
      if (new RegExp(`^(tcp|tcpb|thread tcp|fork tcp) \\S+ ${tcpB.port}$`).test(op)) expect(said, op).toBe('connect EACCES')
    }
    expect([tcpB.seen() - (before[0] as number), udpB.seen() - (before[1] as number)]).toEqual([0, 0])
    expect([await reach(20001, HERE), await reach(20002, HERE)]).toEqual(['ECONNREFUSED', 'ECONNREFUSED'])
    console.log('listen reach', await reach(20001), await reach(20001, HERE), await reach(20002, HERE), 'B saw', tcpB.seen() - (before[0] as number), udpB.seen() - (before[1] as number))
    console.log(site.logs.join('\n'))
  }, 300_000)

  it('grants taken back while the program runs', async () => {
    const all: Array<readonly [CapabilityKind, readonly string[]]> = [['tcp.connect', ['127.0.0.1:*']], ['udp.send', ['127.0.0.1:*']], ['tcp.listen.local', [LISTEN]], ['udp.bind.local', [LISTEN]], ['fs', []]]
    const site = await open('revoke', all)
    const send = await program_(site.view, '/bin/fork.wasm')
    for (const op of [`keep 127.0.0.1 ${tcpA.port}`, 'kw', 'kr', 'ubind 127.0.0.1 20007', `usend 127.0.0.1 ${udpA.port}`, 'urecv', 'listen 127.0.0.1 20008', 'fopen k.txt', 'fw', 'fr', 'write a.txt']) await send(op)
    console.log('reach before', await reach(20008))
    await send('accept')
    for (const capability of ['tcp.connect', 'udp.send', 'tcp.listen.local', 'udp.bind.local', 'fs'] as const) {
      console.log('--- revoke', capability)
      await site.revoke(site.ids[capability] as string)
      const seen = tcpA.seen()
      for (const op of ['kw', 'kr', `tcp 127.0.0.1 ${tcpA.port}`, `usend 127.0.0.1 ${udpA.port}`, 'urecv', `udp 127.0.0.1 ${udpA.port}`, 'accept', 'self 20008', 'fw', 'fr', 'read a.txt', 'write b.txt', 'ls .', `fork tcp 127.0.0.1 ${tcpA.port}`, 'fork read a.txt', `spawn tcp 127.0.0.1 ${tcpA.port}`]) {
        const said = await send(op)
        if (op.startsWith('tcp ') || op.startsWith('fork tcp')) expect(said, `${op} without ${capability}`).toBe('connect EACCES')
        if (capability === 'fs' && /^write /.test(op)) expect(said, op).toBe('open EACCES')
        if (capability === 'fs' && /^(fork )?read /.test(op)) expect(said, op).toContain('ENOENT')
        if (capability === 'fs' && /^ls /.test(op)) expect(said, op).not.toContain('.txt')
      }
      expect(tcpA.seen(), capability).toBe(seen)
      const outside = await reach(20008)
      console.log('reach', outside)
      if (capability === 'tcp.listen.local') expect(outside).toBe('ECONNREFUSED')
    }
    console.log('--- again')
    for (const [capability, patterns] of all) await site.grant(capability, patterns)
    for (const op of ['kw', 'kr', `tcp 127.0.0.1 ${tcpA.port}`, `usend 127.0.0.1 ${udpA.port}`, 'urecv', `udp 127.0.0.1 ${udpA.port}`, 'accept', 'fw', 'fr', 'read a.txt', 'write b.txt', 'ubind 127.0.0.1 20007', `usend 127.0.0.1 ${udpA.port}`, 'urecv', 'listen 127.0.0.1 20008', 'fopen k.txt', 'fw']) await send(op)
    console.log('reach after', await reach(20008))
    console.log(site.logs.join('\n'))
  }, 300_000)
})
