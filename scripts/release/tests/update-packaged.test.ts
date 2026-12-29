import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { verifyManifest } from '../../../src/main/self-update/update-manifest.js'
import { closeRunning, notInstalledByClose, parseArgs, quitByHand, runningPids, serve, signedFolder, startedVersions, versionOf } from '../update-packaged.mjs'

const top = mkdtempSync(join(tmpdir(), 'orivon-update-packaged-'))
afterAll(() => { rmSync(top, { recursive: true, force: true }) })

const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const pkg = join(top, 'Orivon-9.0.0-x86_64.AppImage')
writeFileSync(pkg, 'package')

describe('the arguments', () => {
  it('are the installed program, the newer package and the key', () => {
    expect(parseArgs(['/a/orivon', '--package', 'p', '--key', 'k'])).toEqual({ executable: '/a/orivon', package: 'p', key: 'k' })
    expect(parseArgs(['/a/orivon', '--package', 'p'])).toBeUndefined()
  })

  it('take the version from the name electron-builder gives a package', () => {
    for (const name of ['Orivon-9.0.0-x86_64.AppImage', 'orivon_9.0.0_amd64.deb', 'Orivon-Setup-9.0.0-x64.exe', 'Orivon-9.0.0-arm64.dmg']) expect(versionOf(name)).toBe('9.0.0')
    expect(() => versionOf('Orivon.AppImage')).toThrow()
  })
})

describe('the served folder', () => {
  it('holds a list the browser believes under the throwaway key, and the package', async () => {
    const folder = signedFolder(pkg, privatePem)
    const { server, url } = await serve(folder, pkg)
    try {
      const text = async (path: string): Promise<string> => await (await fetch(`${url}/${path}`)).text()
      const checked = verifyManifest(Buffer.from(await text('orivon-update.json')), await text('orivon-update.json.sig'), [folder.publicPem])
      expect(checked).toMatchObject({ ok: true, version: '9.0.0', files: [{ name: 'Orivon-9.0.0-x86_64.AppImage', size: 7 }] })
      expect(await text(folder.name)).toBe('package')
      expect((await fetch(`${url}/other`)).status).toBe(404)
    } finally {
      server.close()
    }
  })
})

describe('what the run says', () => {
  it('reads the versions of the start-up lines', () => {
    expect(startedVersions('x\n[orivon][startup] {"app":"9.0.0"}\n[orivon][startup] {broken}')).toEqual(['9.0.0'])
  })

  it('finds the living processes from the shared folder', () => {
    mkdirSync(join(top, 'updates', 'in-use'), { recursive: true })
    for (const pid of [11, 12]) writeFileSync(join(top, 'updates', 'in-use', `${String(pid)}.json`), '{}')
    expect(runningPids(top, (pid: number) => pid === 12)).toEqual([12])
  })

  it('closes a Windows browser without forcing it', () => {
    const calls: unknown[] = []
    closeRunning([5], 'win32', ((command: string, args: string[]) => { calls.push([command, ...args]) }) as never)
    expect(calls).toEqual([['taskkill', '/pid', '5']])
  })
})

describe('whether the close installed the update', () => {
  const folder = (ready: unknown, code?: string): string => {
    const at = mkdtempSync(join(tmpdir(), 'orivon-close-'))
    if (ready !== undefined) writeFileSync(join(at, 'ready.json'), JSON.stringify(ready))
    if (code !== undefined) writeFileSync(join(at, 'helper-exit'), code)
    return at
  }

  it('is one started install, and for a .deb the root helper saying it is done', () => {
    expect(notInstalledByClose(folder({ kind: 'nsis', attempts: 1 }))).toBeUndefined()
    expect(notInstalledByClose(folder({ kind: 'deb', attempts: 1 }, '0\n'))).toBeUndefined()
  })

  it('is no when nothing was started, or the root helper gave up', () => {
    expect(notInstalledByClose(folder({ kind: 'nsis', attempts: 0 }))).toMatch(/0 installs/)
    expect(notInstalledByClose(folder({ kind: 'deb', attempts: 1 }, '16\n'))).toMatch(/ended with 16/)
    expect(notInstalledByClose(folder({ kind: 'deb', attempts: 1 }))).toMatch(/no answer/)
    expect(notInstalledByClose(folder(undefined))).toMatch(/gone/)
  })
})

describe('closing the browser as a person does', () => {
  interface Socket { onopen?: () => void, onmessage?: () => void, onclose?: () => void, onerror?: () => void, send: (text: string) => void }
  const ask = async (then: (socket: Socket) => void): Promise<string[]> => {
    const sent: string[] = []
    const server = createServer((_request, response) => { response.end(JSON.stringify({ webSocketDebuggerUrl: 'ws://browser' })) })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    try {
      await quitByHand((server.address() as AddressInfo).port, () => {
        const socket: Socket = { send: (text) => { sent.push(text) } }
        setImmediate(() => { then(socket) })
        return socket as unknown as WebSocket
      })
    } finally { server.close() }
    return sent
  }

  it('is done when the browser hangs up without an answer', async () => {
    expect(await ask((socket) => { socket.onopen?.(); socket.onerror?.() })).toEqual(['{"id":1,"method":"Browser.close"}'])
  })

  it('fails when the browser was never reached', async () => {
    await expect(ask((socket) => { socket.onerror?.() })).rejects.toThrow('took no request')
  })
})
