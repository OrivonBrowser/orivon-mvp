// Opening a PKCS#12 bundle or an encrypted key costs time that follows the iteration count inside the file and not its size,
// and runs synchronously: on the broker's thread it would freeze every tab. The probe opens such credentials on a worker
// thread first, under a deadline. REAL bundles and keys made with `openssl` and a REAL worker: the property is that the
// main thread's event loop keeps turning, which nothing but the real thing can show.

import { createSecureContext } from 'node:tls'
import { performance } from 'node:perf_hooks'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDialTls } from '../tls-adapter.js'
import { createListenSecure } from '../tls-listen-adapter.js'
import { CREDENTIAL_PROBE_MS, MAX_CONCURRENT_PROBES, needsKeyDerivation, probeCredentials, probesRunning, resetProbeBudget } from '../credential-probe.js'
import { generateClientCertFixture, generateCostlyKeyFixture, generateCostlyPfxFixture } from './tls-adapter.test-helpers.js'
import type { ClientCertFixture, CostlyKeyFixture, CostlyPfxFixture } from './tls-adapter.test-helpers.js'

const never = new AbortController().signal
const RANGE = [{ lo: 40000, hi: 49999 }] as const
/** Short, so a test does not wait for the real deadline; the bundle below takes several times as long to open. */
const SHORT_MS = 40

let clients: ClientCertFixture
let costlyPfx: CostlyPfxFixture
let costlyKey: CostlyKeyFixture

beforeAll(() => {
  clients = generateClientCertFixture()
  costlyPfx = generateCostlyPfxFixture(1_000_000)
  costlyKey = generateCostlyKeyFixture(2_000_000)
})

const delay = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

/** A refused bundle's thread runs its derivation to the end (the file's header says why): each case starts once the last one's has. */
beforeEach(async () => {
  resetProbeBudget()
  for (let waited = 0; probesRunning() > 0 && waited < 10_000; waited += 25) await delay(25)
  expect(probesRunning()).toBe(0)
})

/** How long the main thread was unable to run its timers while `work` ran: the longest gap between two ticks of a 5 ms interval. */
async function longestStall (work: () => Promise<unknown>): Promise<number> {
  let last = performance.now()
  let longest = 0
  const ticker = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now }, 5)
  try {
    await work().catch(() => undefined)
    // A stall is measured by the tick that ends it, which comes after the work does.
    await delay(30)
  } finally {
    clearInterval(ticker)
  }
  return longest
}

async function refusal (work: () => Promise<unknown>): Promise<{ code: string, message: string }> {
  try {
    await work()
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
  throw new Error('the call was accepted')
}

describe('which credentials are opened on a worker first', () => {
  it('is every bundle, and every key given a passphrase', () => {
    expect(needsKeyDerivation({ pfx: clients.pfx })).toBe(true)
    expect(needsKeyDerivation({ pfx: clients.pfx, passphrase: 'x' })).toBe(true)
    expect(needsKeyDerivation({ cert: clients.cert, key: clients.encryptedKey, passphrase: clients.passphrase })).toBe(true)
  })

  it('is no plain PEM, no certificate alone, no trust anchors alone and no passphrase without a key', () => {
    expect(needsKeyDerivation({ cert: clients.cert, key: clients.key })).toBe(false)
    expect(needsKeyDerivation({ cert: clients.cert })).toBe(false)
    expect(needsKeyDerivation({ ca: clients.caCert })).toBe(false)
    expect(needsKeyDerivation({ passphrase: 'x' })).toBe(false)
    expect(needsKeyDerivation({})).toBe(false)
  })

  it('has a provisional deadline of 250 ms and two openings at once', () => {
    expect(CREDENTIAL_PROBE_MS).toBe(250)
    expect(MAX_CONCURRENT_PROBES).toBe(2)
  })
})

describe('credentials that open within the deadline', () => {
  it('report that they load, without the main thread having opened them', async () => {
    expect(await probeCredentials({ pfx: clients.pfx, passphrase: clients.passphrase })).toEqual({ loads: true })
    expect(await probeCredentials({ cert: clients.cert, key: clients.encryptedKey, passphrase: clients.passphrase })).toEqual({ loads: true })
  })

  it('report the runtime\'s own code when they cannot be opened at all, as the main thread would have met it', async () => {
    const wrong = { cert: clients.cert, key: clients.encryptedKey, passphrase: 'not-the-passphrase' }
    let expected: string | undefined
    try { createSecureContext(wrong) } catch (error) { expected = (error as { code?: string }).code }

    expect(expected).toBeDefined()
    expect(await probeCredentials(wrong)).toEqual({ loads: false, code: expected })
    expect(await probeCredentials({ pfx: new Uint8Array([1, 2, 3]), passphrase: 'x' })).toMatchObject({ loads: false })
  })

  it('need nothing from a worker when no key derivation is involved', async () => {
    expect(await probeCredentials({ cert: clients.cert, key: clients.key })).toEqual({ loads: true })
  })
})

describe('credentials that take longer than the deadline', () => {
  it('are refused as invalid, naming the bundle, the passphrase left out of the words', async () => {
    const { code, message } = await refusal(async () => await probeCredentials({ pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }, { deadlineMs: SHORT_MS }))

    expect(code).toBe('invalid')
    expect(message).toBe('pfx is too costly to decrypt')
    expect(message).not.toContain(costlyPfx.passphrase)
  })

  it('are refused as invalid, naming the key, for an encrypted key', async () => {
    const { code, message } = await refusal(async () => await probeCredentials({ cert: costlyKey.cert, key: costlyKey.key, passphrase: costlyKey.passphrase }, { deadlineMs: SHORT_MS }))

    expect(code).toBe('invalid')
    expect(message).toBe('key is too costly to decrypt')
  })

  it('leave the main thread turning: the same bundle opened there stalls it for the whole derivation', async () => {
    const opened = { pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }
    const onMainThread = await longestStall(async () => { createSecureContext({ pfx: Buffer.from(opened.pfx), passphrase: opened.passphrase }) })
    expect(onMainThread, 'the fixture is costly enough to show the problem').toBeGreaterThan(150)

    const probed = await longestStall(async () => await probeCredentials(opened, { deadlineMs: SHORT_MS }))
    expect(probed).toBeLessThan(onMainThread / 2)
  })

  it('refuse a listener before any port is bound, and the main thread never opens the bundle', async () => {
    const listen = createListenSecure({ credentialMs: SHORT_MS })
    let outcome: { code: string, message: string } | undefined
    const stalled = await longestStall(async () => {
      outcome = await refusal(async () => await listen(RANGE, never, 'local', { pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }))
    })

    expect(outcome).toEqual({ code: 'invalid', message: 'pfx is too costly to decrypt' })
    expect(stalled).toBeLessThan(150)
  })

  it('refuse a connectSecure dial before it connects anywhere', async () => {
    const dial = createDialTls({ credentialMs: SHORT_MS })
    // Port 1 refuses a connection, which would be `unreachable`: the credentials are refused first.
    const { code, message } = await refusal(async () => await dial({ host: '127.0.0.1', port: 1 }, { pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }, never))

    expect(code).toBe('invalid')
    expect(message).toBe('pfx is too costly to decrypt')
  })
})

describe('a worker that cannot be stopped holds its place until it ends', () => {
  it('refuses a further opening as a limit while the earlier ones are still deriving, and accepts one once they end', async () => {
    const costly = { pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }
    const early = Array.from({ length: MAX_CONCURRENT_PROBES }, async () => await probeCredentials(costly, { deadlineMs: SHORT_MS }).catch((error: unknown) => error))
    // Terminating a worker cannot interrupt a native key derivation: the thread runs on, and counts.
    const rejected = await Promise.all(early)
    expect(rejected.map((error) => (error as { code: string }).code)).toEqual(['invalid', 'invalid'])

    const crowded = await refusal(async () => await probeCredentials({ pfx: clients.pfx, passphrase: clients.passphrase }))
    expect(crowded.code).toBe('limit')
    expect(probesRunning()).toBe(MAX_CONCURRENT_PROBES)

    const ended = async (): Promise<boolean> => {
      try { await probeCredentials({ pfx: clients.pfx, passphrase: clients.passphrase }); return true } catch { return false }
    }
    let accepted = false
    for (let waited = 0; waited < 5_000 && !accepted; waited += 100) {
      accepted = await ended()
      if (!accepted) await delay(100)
    }
    expect(accepted, 'the slots free once the derivations end').toBe(true)
  })
})

describe('the main thread\'s budget for opening credentials', () => {
  /** Long enough that the fixture loads within it: the point is what a bundle that loads costs afterwards. */
  const GENEROUS_MS = 10_000

  it('is spent by what a bundle took to open, and a further one is refused as a limit once it is gone', async () => {
    const costly = { pfx: costlyPfx.pfx, passphrase: costlyPfx.passphrase }
    let loaded = 0
    let refused: { code: string, message: string } | undefined
    for (; loaded < 10 && refused === undefined; loaded += 1) {
      refused = await refusal(async () => await probeCredentials(costly, { deadlineMs: GENEROUS_MS })).catch(() => undefined)
    }

    expect(refused, 'a stream of costly bundles that each fit the deadline is stopped').toEqual({ code: 'limit', message: 'TLS credentials are being opened too often; wait and retry' })
    expect(loaded, 'the first one is not refused').toBeGreaterThan(1)

    resetProbeBudget()
    expect(await probeCredentials({ pfx: clients.pfx, passphrase: clients.passphrase })).toEqual({ loads: true })
  })

  it('is spent by a person\'s own bundle next to nothing', async () => {
    for (let call = 0; call < 10; call += 1) {
      expect(await probeCredentials({ pfx: clients.pfx, passphrase: clients.passphrase })).toEqual({ loads: true })
    }
  })
})

describe('the size of a key a handshake would sign with', () => {
  let client: ClientCertFixture
  let pfx: CostlyPfxFixture
  beforeAll(async () => {
    client = await generateClientCertFixture()
    pfx = await generateCostlyPfxFixture(1)
  })

  it('refuses one over the limit, from PEM and from a bundle', async () => {
    await expect(probeCredentials({ cert: client.cert, key: client.key }, { maxKeyBits: 1024 })).rejects.toMatchObject({ code: 'invalid', message: 'cert holds a key over 1024 bits' })
    await expect(probeCredentials({ key: client.key }, { maxKeyBits: 1024 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(probeCredentials({ pfx: pfx.pfx, passphrase: pfx.passphrase }, { maxKeyBits: 1024 })).rejects.toMatchObject({ code: 'invalid', message: 'pfx holds a key over 1024 bits' })
  })

  it('takes an ordinary one', async () => {
    await expect(probeCredentials({ cert: client.cert, key: client.key })).resolves.toMatchObject({ loads: true })
    await expect(probeCredentials({ pfx: pfx.pfx, passphrase: pfx.passphrase })).resolves.toMatchObject({ loads: true })
  })
})
