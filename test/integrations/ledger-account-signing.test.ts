// The Ledger Account fixture as the wallet meets it: the declaration in its orivon.json read by the real manifest reader, the host
// (test/apps/integrations/ledger-account/site/host.js) behind the real proxy that stands in the wallet (src/main/wallet/integration-account.ts), and
// a Nano X in software below it. A signature the device makes passes the proxy's own check against the key it first gave, which is the check that
// stands in for a conformance badge; a device that is not the one the account was added from is never asked to sign. Nothing here launches Electron.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import type { AccountIntegration } from '../../src/contracts/index.js'
import type { IntegrationEntry } from '../../src/integrations/registry-model.js'
import { parseManifest } from '../../src/loader/manifest/manifest.js'
import { createIntegrationAccount } from '../../src/main/wallet/integration-account.js'
import type { SignRequest } from '../../src/wallet/account.js'
import { ethPayload } from '../../src/wallet/sign-payloads/eth.js'
import { verifySignature } from '../../src/wallet/verify-signature.js'
import { accountStore, createLedgerAccount, ledgerOpener } from '../apps/integrations/ledger-account/site/host.js'
import { checksumAddress, compressPublicKey } from '../apps/integrations/ledger-account/site/ledger-eth.js'
import { FakeHid, FakeHidDevice, FakeLedger, memoryStorage } from './ledger-device-support.js'
import type { FakeLedgerOptions } from './ledger-device-support.js'

const FIXTURE = fileURLToPath(new URL('../apps/integrations/ledger-account/', import.meta.url))
const SITE = join(FIXTURE, 'site')
const ORIGIN = 'https://ledger.example'
const SCHEME = 'secp256k1-ecdsa'
const PATH = 'm/44\'/60\'/0\'/0/0'
const bytesFor = (length: number): Uint8Array => Uint8Array.from({ length }, (_x, at) => (at * 17 + 5) & 0xff)

function declaration (): AccountIntegration {
  const read = parseManifest(readFileSync(join(FIXTURE, 'orivon.json'), 'utf8'))
  if (!read.ok) throw new Error(`the manifest is not accepted: ${read.reason}`)
  const [first] = read.manifest.integrations ?? []
  if (first?.type !== 'account') throw new Error('the manifest does not declare an Account')
  return first
}

const entry = (): IntegrationEntry =>
  ({ id: `${ORIGIN}#ledger`, principal: `integration:${ORIGIN}#ledger`, type: 'account', key: 'account', origin: ORIGIN, builtIn: false, name: 'Ledger', scope: 'browser', state: 'on', order: 0, declaration: declaration(), installedAt: 1 }) as IntegrationEntry

/** The host over a Nano X in software, and the wallet's proxy over the host, calling it as the host's runtime does. */
function rig (options: FakeLedgerOptions = {}) {
  const fake = new FakeLedger(options)
  const device = new FakeHidDevice(fake)
  const hid = new FakeHid([device])
  const store = accountStore(memoryStorage())
  const states: Array<Record<string, unknown>> = []
  const account = createLedgerAccount({ store, open: ledgerOpener(hid), notify: (state) => { states.push(state as Record<string, unknown>) } })
  const strike = vi.fn()
  const context = { signal: new AbortController().signal }
  const protocol = account.protocol as unknown as Record<string, (...args: unknown[]) => unknown>
  const provider = createIntegrationAccount({ entry, call: async (fn, args) => await protocol[fn]?.({ depth: 0, deadlineAt: Date.now() + 60_000, ...context }, ...args), strike })
  const seen = { fake, device, hid, store, states, account, strike, provider, context }
  return {
    ...seen,
    /** What the add page does: reads the key and address of `path` from the device and keeps the account. */
    add: (path = PATH) => store.add({ path, address: checksumAddress(fake.addressDigits(path)), publicKey: compressPublicKey(fake.publicKey(path)) }),
    request: (payloadType: SignRequest['payloadType'], payload: Uint8Array, path = PATH): SignRequest => ({ scheme: SCHEME, path, payloadType, payload, context: {} }),
    key: (path = PATH): Uint8Array => compressPublicKey(fake.publicKey(path)),
    last: () => states[states.length - 1]
  }
}

const sealed = (type: 'eth-transaction' | 'eth-personal-message' | 'eth-typed-data', body: Uint8Array): Uint8Array => ethPayload(type, body)
const ping = new TextEncoder().encode(JSON.stringify({ types: { Ping: [{ name: 'n', type: 'uint256' }] }, primaryType: 'Ping', domain: { name: 'Ping', chainId: 1 }, message: { n: 1 } }))
const TO = '0x3535353535353535353535353535353535353535'

describe('the Ledger Account listed and read through the wallet\'s proxy', () => {
  it('lists the account that was added, in the shape the proxy accepts, with the origin of the registry', async () => {
    const { provider, add, strike } = rig()
    expect(await provider.accountList()).toEqual([])
    const added = add()
    expect(await provider.accountTypes()).toEqual(['ledger'])
    expect(await provider.accountList()).toEqual([{ id: added.id, providerOrigin: ORIGIN, type: 'ledger', label: added.label, createdAt: added.createdAt, backedUp: true, state: 'ready' }])
    expect(added.label).toMatch(/^Ledger 0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}$/)
    expect(await provider.getAccountDescriptor(added.id)).toEqual(declaration().descriptors)
    expect(strike).not.toHaveBeenCalled()
  })

  it('answers the key of an added path with no device, and reads any other path of the two key lists once', async () => {
    const { provider, fake, add, key } = rig()
    const { id } = add()
    expect(await provider.accountGetKey(id, { scheme: SCHEME, path: PATH })).toEqual({ ok: true, publicKey: key() })
    expect(fake.log).toEqual([])
    for (const path of ['m/44\'/60\'/2\'/0/0', 'm/44\'/60\'/0\'/0/9']) {
      expect(await provider.accountGetKey(id, { scheme: SCHEME, path })).toEqual({ ok: true, publicKey: key(path) })
      expect(await provider.accountGetKey(id, { scheme: SCHEME, path })).toEqual({ ok: true, publicKey: key(path) })
    }
    expect(fake.log).toHaveLength(2)
  })

  it('serves only the two key lists, Ethereum\'s coin type and ECDSA, and only the account that was added', async () => {
    const { provider, fake, account, add } = rig()
    const { id } = add()
    for (const path of ['m/44\'/60\'/0\'/1/0', 'm/44\'/0\'/0\'/0/0', 'm/44\'/60\'/0\'/0/2147483648', 'm/44\'/60\'/0\'/0/00', 'm/84\'/60\'/0\'/0/0', 'm/44\'/60\'/0\'/0/0/0']) {
      expect(await provider.accountGetKey(id, { scheme: SCHEME, path }), path).toEqual({ ok: false, reason: 'path-not-served' })
      // The host refuses by itself what the proxy would, because a different wallet would not.
      expect(await account.protocol.accountGetKey({}, id, { scheme: SCHEME, path }), path).toEqual({ ok: false, reason: 'path-not-served' })
    }
    expect(await account.protocol.accountGetKey({}, id, { scheme: 'secp256k1-schnorr', path: PATH })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.protocol.accountGetKey({}, 'nobody', { scheme: SCHEME, path: PATH })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await account.protocol.accountCipher()).toEqual({ ok: false, reason: 'unsupported' })
    expect(fake.log).toEqual([])
  })
})

describe('a signature from the device, checked by the proxy', () => {
  it('signs a personal message, an EIP-1559 transaction, a legacy one and typed data, and the proxy accepts each against the key it first read', async () => {
    const { provider, fake, add, request, key, strike, states } = rig({ legacyChainId: 137 })
    const { id } = add()
    const typed = hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 3, maxPriorityFeePerGas: 5n, maxFeePerGas: 9n, gas: 90_000n, to: TO, value: 7n, data: `0x${'cd'.repeat(200)}` }).slice(2))
    const legacy = hexToBytes(serializeTransaction({ type: 'legacy', chainId: 137, nonce: 3, gasPrice: 9n, gas: 21_000n, to: TO, value: 7n }).slice(2))
    const cases: Array<[SignRequest['payloadType'], Uint8Array]> = [
      ['eth-personal-message', sealed('eth-personal-message', new TextEncoder().encode('hello from a test'))],
      ['eth-personal-message', sealed('eth-personal-message', bytesFor(300))],
      ['eth-transaction', sealed('eth-transaction', typed)],
      ['eth-transaction', sealed('eth-transaction', legacy)],
      ['eth-typed-data', sealed('eth-typed-data', ping)]
    ]
    for (const [type, payload] of cases) {
      const result = await provider.accountOperate(id, request(type, payload))
      expect(result, type).toMatchObject({ ok: true })
      if (!result.ok) continue
      expect(await verifySignature({ scheme: SCHEME, payloadType: type, payload, publicKey: key(), signature: result.signature })).toBe('valid')
    }
    expect(fake.signatures).toBe(cases.length)
    expect(strike).not.toHaveBeenCalled()
    // Each signature was preceded by a read of the key from the device, and showed the person the third step while it waited.
    expect(states.filter((state) => state['signing'] === true)).toHaveLength(cases.length)
    expect(states[states.length - 1]).toEqual({ step: 3, word: null, signing: false })
  })

  it('signs at any other path of the two key lists, after reading its key from the device', async () => {
    const { provider, add, request, key, fake } = rig()
    const { id } = add()
    for (const path of ['m/44\'/60\'/4\'/0/0', 'm/44\'/60\'/0\'/0/12']) {
      const payload = sealed('eth-personal-message', bytesFor(9))
      const result = await provider.accountOperate(id, request('eth-personal-message', payload, path))
      expect(result, path).toMatchObject({ ok: true })
      if (result.ok) expect(await verifySignature({ scheme: SCHEME, payloadType: 'eth-personal-message', payload, publicKey: key(path), signature: result.signature })).toBe('valid')
    }
    expect(fake.signatures).toBe(2)
  })
})

describe('what the person is told when the device cannot sign', () => {
  const message = sealed('eth-personal-message', bytesFor(5))

  it.each([
    ['the person rejects on the device', { reject: true }, 'rejected', { step: 3, word: 'rejected' }],
    ['the Ethereum app is not open', { app: 'dashboard' }, 'needs-setup', { step: 2, word: 'no-app' }],
    ['the device is locked', { locked: true }, 'locked', { step: 1, word: 'locked' }]
  ] satisfies Array<[string, FakeLedgerOptions, string, object]>)('refuses with a reason the wallet knows, and says so to the panel, when %s', async (_name, options, reason, shown) => {
    const { provider, fake, add, request, strike, last } = rig(options)
    const { id } = add()
    expect(await provider.accountOperate(id, request('eth-personal-message', message))).toEqual({ ok: false, reason })
    expect(last()).toMatchObject({ ...shown, signing: false })
    expect(fake.signatures).toBe(0)
    expect(strike).not.toHaveBeenCalled()
  })

  it('refuses with "needs-setup" and "no-device" when no Ledger is plugged in', async () => {
    const { provider, hid, device, add, request, last } = rig()
    const { id } = add()
    hid.unplug(device)
    expect(await provider.accountOperate(id, request('eth-personal-message', message))).toEqual({ ok: false, reason: 'needs-setup' })
    expect(last()).toEqual({ step: 1, word: 'no-device', signing: false })
  })

  it('refuses typed data with the words for blind signing while it is off, and still signs a message', async () => {
    const { provider, add, request, last } = rig({ blindSigning: false })
    const { id } = add()
    expect(await provider.accountOperate(id, request('eth-typed-data', sealed('eth-typed-data', ping)))).toEqual({ ok: false, reason: 'unsupported' })
    expect(last()).toEqual({ step: 3, word: 'blind', signing: false })
    expect(await provider.accountOperate(id, request('eth-personal-message', message))).toMatchObject({ ok: true })
  })

  it('never asks a device that is not the one the account was added from to sign, and the proxy is given nothing to count against it', async () => {
    const { provider, fake, hid, device, add, request, strike, last } = rig()
    const { id } = add()
    const other = new FakeHidDevice(new FakeLedger({ seed: 'another device' }))
    hid.unplug(device)
    hid.devices = [other]
    expect(await provider.accountOperate(id, request('eth-personal-message', message))).toEqual({ ok: false, reason: 'failed' })
    expect(last()).toEqual({ step: 1, word: 'other-device', signing: false })
    expect(other.ledger.signatures).toBe(0)
    expect(fake.signatures).toBe(0)
    expect(strike).not.toHaveBeenCalled()
  })

  it('stops waiting when the call is abandoned, closes the line, and the next call opens a new one', async () => {
    const { provider, fake, device, add, request, context, states } = rig({ hold: new Promise<void>(() => {}) })
    const { id } = add()
    const controller = new AbortController()
    context.signal = controller.signal
    const waiting = provider.accountOperate(id, request('eth-personal-message', message))
    await vi.waitFor(() => { expect(states.some((state) => state['signing'] === true)).toBe(true) })
    controller.abort()
    expect(await waiting).toEqual({ ok: false, reason: 'failed' })
    expect(device.opened).toBe(false)
    delete fake.options.hold
    context.signal = new AbortController().signal
    expect(await provider.accountOperate(id, request('eth-personal-message', message))).toMatchObject({ ok: true })
    expect(device.opened).toBe(true)
  })
})

describe('what the host refuses before it asks the device', () => {
  it('refuses a payload of another kind, one whose first byte names another kind, an empty one and a scheme that is not ECDSA', async () => {
    const { account, fake, add } = rig()
    const { id } = add()
    const ask = async (request: Record<string, unknown>) => await account.protocol.accountOperate({}, id, { scheme: SCHEME, path: PATH, context: {}, ...request })
    const personal = sealed('eth-personal-message', bytesFor(4))
    expect(await ask({ payloadType: 'nostr-event', payload: personal })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await ask({ payloadType: 'eth-transaction', payload: personal })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await ask({ payloadType: 'eth-personal-message', payload: new Uint8Array(0) })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await ask({ payloadType: 'eth-personal-message', payload: 'text' })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await ask({ payloadType: 'eth-personal-message', payload: personal, scheme: 'secp256k1-schnorr' })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await ask({ payloadType: 'eth-personal-message', payload: personal, path: 'm/44\'/60\'/0\'/9/9' })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.protocol.accountOperate({}, 'nobody', { scheme: SCHEME, path: PATH, payloadType: 'eth-personal-message', payload: personal, context: {} })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(fake.log).toEqual([])
  })
})

describe('the panel\'s probe', () => {
  it('says which of the three steps the person is at', async () => {
    for (const [options, expected] of [
      [{}, { step: 3, word: null, signing: false }],
      [{ app: 'dashboard' }, { step: 2, word: 'no-app', signing: false }],
      [{ locked: true }, { step: 1, word: 'locked', signing: false }]
    ] satisfies Array<[FakeLedgerOptions, object]>) {
      const { account, states } = rig(options)
      await account.probe()
      expect(states).toEqual([expected])
    }
    const { account, hid, device, states } = rig()
    hid.unplug(device)
    await account.probe()
    expect(states).toEqual([{ step: 1, word: 'no-device', signing: false }])
  })

  it('does not touch the device while a signature waits for the person, and repeats what it said', async () => {
    const { provider, account, fake, add, request, states } = rig({ hold: new Promise<void>(() => {}) })
    const { id } = add()
    void provider.accountOperate(id, request('eth-personal-message', sealed('eth-personal-message', bytesFor(3))))
    await vi.waitFor(() => { expect(states.some((state) => state['signing'] === true)).toBe(true) })
    const before = fake.log.length
    await account.probe()
    expect(fake.log).toHaveLength(before)
    expect(states[states.length - 1]).toEqual({ step: 3, word: null, signing: true })
  })
})

describe('the accounts kept in the page\'s storage', () => {
  it('keeps an account once per path, numbers them, and refuses a path outside the declaration', () => {
    const { store, fake, add } = rig()
    const first = add()
    expect(add()).toEqual(first)
    const second = add('m/44\'/60\'/0\'/0/1')
    expect([first.id, second.id]).toEqual(['ledger-1', 'ledger-2'])
    expect(store.accounts().map((account) => account.path)).toEqual([PATH, 'm/44\'/60\'/0\'/0/1'])
    expect(store.keyAt('m/44\'/60\'/0\'/0/1')).toBeDefined()
    expect(() => store.add({ path: 'm/44\'/60\'/0\'/1/0', address: '0x00', publicKey: fake.publicKey(PATH) })).toThrow(/does not list/)
  })

  it('reads storage it cannot make sense of as having no accounts', () => {
    const storage = memoryStorage()
    for (const text of ['not json', 'null', '{"accounts":5,"keys":{}}', '{"accounts":[{"id":"x"}],"keys":{}}']) {
      storage.setItem('ledger-account', text)
      expect(accountStore(storage).accounts(), text).toEqual([])
    }
  })
})

describe('the fixture\'s files', () => {
  const files = readdirSync(SITE).sort()
  const read = (name: string): string => readFileSync(join(SITE, name), 'utf8')

  it('declares one Ledger Account that holds its keys on a device, asks for Ledger\'s USB interface and for nothing else', () => {
    const account = declaration()
    expect(account).toMatchObject({ id: 'ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html', hid: [{ vendorId: 0x2c97 }] })
    expect(account.uses).toBeUndefined()
    expect(account.descriptors).toEqual([{
      algorithm: { mode: 'hd-wallet', scheme: SCHEME, capabilities: ['sign'] },
      key: { keyList: ['m/44\'/60\'/{0-*}\'/0/0', 'm/44\'/60\'/0\'/0/{0-*}'], held: 'device' },
      context: { maxPayloadSize: 4096 }
    }])
    const manifest = parseManifest(readFileSync(join(FIXTURE, 'orivon.json'), 'utf8'))
    expect(manifest.ok && manifest.manifest.capabilities).toEqual({})
  })

  it('names every file of its bundle in the manifest, so the install pins them all, and no file that is not there', () => {
    const manifest = parseManifest(readFileSync(join(FIXTURE, 'orivon.json'), 'utf8'))
    if (!manifest.ok) throw new Error(manifest.reason)
    expect([manifest.manifest.entry, ...(manifest.manifest.assets ?? [])].sort()).toEqual(files)
    expect(files).toEqual(expect.arrayContaining(['host.html', 'host.js', 'panel.html', 'panel.js', 'ledger-hid.js', 'ledger-eth.js']))
  })

  it('imports nothing from the browser and reaches nothing: every import is a file of the bundle, and there is no network call', () => {
    for (const name of files.filter((file) => file.endsWith('.js'))) {
      const text = read(name)
      for (const [, specifier] of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        expect(specifier, `${name} imports ${String(specifier)}`).toMatch(/^\.\/[a-z-]+\.js$/)
        expect(files, `${name} imports ${String(specifier)}`).toContain((specifier as string).slice(2))
      }
      expect(text, name).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b|require\(/)
      expect(text.split('\n').length, name).toBeLessThanOrEqual(500)
    }
  })
})
