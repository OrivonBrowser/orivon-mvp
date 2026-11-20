// The signer's entry as a real process, bundled whole by esbuild (the main build puts the packages in chunks the entry
// requires above its own code, so it is not the same file), with only the parent port stubbed: what is left of the network doors
// before service.ts runs and once the process listens, and that it still signs. The unit tests of seal.ts cannot show
// the second half, that nothing it needs was removed with the rest.
import { fork } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from '@noble/hashes/utils.js'
import { mnemonicToEntropy } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english'
import esbuild from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// test:changed reads src/protocols/account-signer/ src/wallet/ src/nostr/

const HARDHAT = 'test test test test test test test test test test test junk'
const HARDHAT_KEY = '038318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed75'
const ENTRY = join(import.meta.dirname, '..', 'entry.ts')

/** Stands in for the utility process's parent port over the IPC channel a plain Node child has, and reports what the globals are when the entry starts listening. */
const PARENT_PORT_STUB = `
const attempt = (name) => { try { require(name); return 'loaded' } catch (error) { return String(error && error.message) } }
process.parentPort = {
  postMessage: (data) => { process.send({ kind: 'post', data }) },
  on: (event, listener) => {
    process.on('message', (message) => { if (message && message.kind === 'to') listener({ data: message.data }) })
    process.send({ kind: 'probe', probe: {
      fetch: typeof fetch, webSocket: typeof WebSocket, xhr: typeof XMLHttpRequest, eventSource: typeof EventSource,
      builtin: typeof process.getBuiltinModule, binding: typeof process.binding,
      net: attempt('node:net'), tls: attempt('tls'), http: attempt('node:http'), dns: attempt('node:dns'), childProcess: attempt('child_process')
    } })
  }
}
`

/** Appended to service.ts, so it runs when that module loads, which is after the entry's first import and before its own code. */
const LOAD_PROBE = `
;(process as { send?: (message: unknown) => void }).send?.({ kind: 'load', probe: { fetch: typeof fetch, webSocket: typeof WebSocket, builtin: typeof (process as { getBuiltinModule?: unknown }).getBuiltinModule } })
`

interface Posted { readonly kind: string, readonly data?: Record<string, unknown>, readonly probe?: Record<string, string> }

let scratch = ''
let child: ChildProcess | undefined
const seen: Posted[] = []

async function waitFor (match: (message: Posted) => boolean): Promise<Posted> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const found = seen.find(match)
    if (found !== undefined) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('the signer process did not answer')
}

const send = (data: Record<string, unknown>): void => { child?.send({ kind: 'to', data }, () => undefined) }

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-account-signer-'))
  const built = await esbuild.build({ entryPoints: [ENTRY], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
    plugins: [{ name: 'load-probe', setup: (build) => { build.onLoad({ filter: /account-signer[\\/]service\.ts$/ }, (args) => ({ contents: readFileSync(args.path, 'utf8') + LOAD_PROBE, loader: 'ts' })) } }] })
  writeFileSync(join(scratch, 'signer.cjs'), built.outputFiles[0]?.text ?? '')
  writeFileSync(join(scratch, 'stub.cjs'), PARENT_PORT_STUB)
  child = fork(join(scratch, 'signer.cjs'), [], { execArgv: ['--require', join(scratch, 'stub.cjs')], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  child.on('message', (message: Posted) => { seen.push(message) })
})

afterAll(() => {
  child?.kill()
  rmSync(scratch, { recursive: true, force: true })
})

describe('the account signer as a process', () => {
  it('has the network globals gone before service.ts loads', async () => {
    const { probe } = await waitFor((message) => message.kind === 'load')
    expect(probe).toEqual({ fetch: 'undefined', webSocket: 'undefined', builtin: 'undefined' })
  })

  it('has no way left to reach a network by the time it listens', async () => {
    const { probe } = await waitFor((message) => message.kind === 'probe')
    expect(probe).toMatchObject({ fetch: 'undefined', webSocket: 'undefined', xhr: 'undefined', eventSource: 'undefined', builtin: 'undefined', binding: 'undefined' })
    for (const name of ['net', 'tls', 'http', 'dns', 'childProcess'] as const) expect(probe?.[name]).toContain('has no network')
  })

  it('says it is sealed when asked to start', async () => {
    send({ type: 'start', config: {} })
    const ready = await waitFor((message) => message.data?.['type'] === 'ready')
    expect(ready.data).toEqual({ type: 'ready', sealed: true })
  })

  it('still unlocks an account and answers a key request', async () => {
    send({ type: 'unlock', id: 1, accountId: 'one', entropyHex: bytesToHex(mnemonicToEntropy(HARDHAT, wordlist)) })
    expect((await waitFor((message) => message.data?.['id'] === 1)).data).toMatchObject({ type: 'reply', ok: true })
    send({ type: 'request', id: 2, accountId: 'one', job: { kind: 'get-key', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0' } })
    const reply = (await waitFor((message) => message.data?.['id'] === 2)).data as { ok: boolean, result: { publicKey: Uint8Array } }
    expect(reply.ok).toBe(true)
    expect(bytesToHex(Uint8Array.from(reply.result.publicKey))).toBe(HARDHAT_KEY)
  })

  it('drops a message that is not one it acts on, and goes on', async () => {
    send({ type: 'unlock', id: 3, accountId: 'one', entropyHex: 'not hexadecimal' })
    send({ type: 'request', id: 4, accountId: 'unknown', job: { kind: 'get-key', scheme: 'secp256k1-ecdsa', path: 'm/0\'' } })
    const reply = await waitFor((message) => message.data?.['id'] === 4)
    expect(reply.data).toMatchObject({ ok: false, reason: 'locked' })
    expect(seen.some((message) => message.data?.['id'] === 3)).toBe(false)
  })
})
