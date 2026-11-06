import { describe, expect, it } from 'vitest'
import { bucketOf, createScoreProviderClient, providerBase, SETTLED_KEPT } from '../score-provider-client.js'
import { MAX_ROWS } from '../../integrations/entry-codec.js'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../../protocols/route-pace.js'
import type { FetchedJson } from '../score-provider-client.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'

const ASGARDEX = 'sha256:26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf'
const BASE = 'http://127.0.0.1:7860/score'
const DESCRIPTOR = { standard: SCORE_STANDARD, name: 'Test provider', bucketHexChars: 2 }
const EVALUATION = { id: ASGARDEX, name: 'ASGARDEX', evaluated: '2026-10-03', trustlessity: { level: 3 } }

function fakeProvider (files: Record<string, FetchedJson>): { fetchJson: (url: string) => Promise<FetchedJson>, asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    fetchJson: async (url) => {
      asked.push(url)
      return files[url] ?? { kind: 'missing' }
    }
  }
}

function client (files: Record<string, FetchedJson>, address = BASE, clock = { t: 0 }): { verdictFor: (id: string) => Promise<unknown>, asked: string[] } {
  const provider = fakeProvider(files)
  const { verdictFor } = createScoreProviderClient({ providerAddress: () => address, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
  return { verdictFor, asked: provider.asked }
}

const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const withAsgardex: Record<string, FetchedJson> = {
  [`${BASE}/provider.json`]: ok(DESCRIPTOR),
  [`${BASE}/website/4c.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: '4c', entries: [EVALUATION] })
}

describe('bucketOf', () => {
  it('matches the test vectors the standard publishes', () => {
    expect(bucketOf(ASGARDEX, 8)).toBe('4c965259')
    expect(bucketOf('sha256:b6761c9738dab8dae6c3ac00c9d048e26992ebbd5f095601f1b8e4782ee24cb2', 8)).toBe('daf1e649')
    expect(bucketOf('cid:bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q', 2)).toBe('c6')
    expect(bucketOf('arw:7hY2dQxLwq0tZ5Nf_3vKpB8mR1cJ4sEoUaGiTkWnXyA', 8)).toBe('68d3be4e')
    expect(bucketOf(`btmh:1220${'0123456789abcdef'.repeat(4)}`, 8)).toBe('26e6b79d')
    expect(bucketOf('btih:0123456789abcdef0123456789abcdef01234567', 8)).toBe('4f44e2c6')
    expect(bucketOf('ethfs:0123456789abcdef0123456789abcdef01234567', 8)).toBe('5386d69d')
  })
})

describe('providerBase', () => {
  const noDev = (): boolean => false

  it('resolves an address the way the address bar does, for every protocol it opens', () => {
    expect(providerBase('http://127.0.0.1:7860/score/', noDev)).toBe(BASE)
    expect(providerBase('127.0.0.1:7860/score', noDev)).toBe(BASE)
    expect(providerBase('https://scores.example/score?x=1#top', noDev)).toBe('https://scores.example/score')
    expect(providerBase('scores.eth/score', noDev)).toBe('https://scores.eth/score')
    expect(providerBase('scores.eth', (host) => host === 'scores.eth')).toBe('http://scores.eth')
    expect(providerBase('ipfs://bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q/score', noDev))
      .toBe('https://ipfs.orivon/bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q/score')
  })

  it('refuses text the address bar would search for, or a scheme it would never load', () => {
    expect(providerBase('my provider', noDev)).toBeUndefined()
    expect(providerBase('javascript:alert(1)', noDev)).toBeUndefined()
    expect(providerBase('file:///etc/score', noDev)).toBeUndefined()
  })
})

describe('createScoreProviderClient', () => {
  it('asks nobody when no provider is set', async () => {
    const { verdictFor, asked } = client(withAsgardex, '  ')
    expect(await verdictFor(ASGARDEX)).toEqual({ status: 'off' })
    expect(asked).toEqual([])
  })

  it('reads the descriptor, then only the bucket the identifier falls in', async () => {
    const { verdictFor, asked } = client(withAsgardex)
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged', provider: { name: 'Test provider', address: BASE }, evaluation: { name: 'ASGARDEX', trustlessity: { level: 3, privacy: false } } })
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/website/4c.json`])
  })

  it('finds the provider in its `score/` folder when the address names the site that publishes it', async () => {
    const site = 'http://127.0.0.1:7860'
    const { verdictFor, asked } = client(withAsgardex, `${site}/`)
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged', provider: { name: 'Test provider', address: `${site}/` } })
    expect(asked).toEqual([`${site}/provider.json`, `${BASE}/provider.json`, `${BASE}/website/4c.json`])
  })

  it('never puts the identifier itself in a request', async () => {
    const { verdictFor, asked } = client(withAsgardex)
    await verdictFor(ASGARDEX)
    expect(asked.some((url) => url.includes(ASGARDEX.slice(7)))).toBe(false)
  })

  it('reports no score for a bucket that does not exist or does not list the identifier', async () => {
    expect(await client({ [`${BASE}/provider.json`]: ok(DESCRIPTOR) }).verdictFor(ASGARDEX)).toEqual({ status: 'no-score', provider: { name: 'Test provider', address: BASE } })
    const other = 'sha256:' + '0'.repeat(64)
    const { verdictFor } = client({ ...withAsgardex, [`${BASE}/website/${bucketOf(other, 2)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(other, 2), entries: [EVALUATION] }) })
    expect(await verdictFor(other)).toMatchObject({ status: 'no-score' })
  })

  it('says the provider did not answer, never "no score", when its files are missing, broken or unreachable', async () => {
    expect(await client({}).verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable', reason: expect.stringMatching(/provider\.json does not exist/) })
    expect(await client({ [`${BASE}/provider.json`]: ok({ name: 'No standard' }) }).verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
    expect(await client({ [`${BASE}/provider.json`]: { kind: 'failed', reason: 'could not be reached.' } }).verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable', reason: 'could not be reached.' })
    expect(await client({ ...withAsgardex, [`${BASE}/website/4c.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: '4d', entries: [] }) }).verdictFor(ASGARDEX))
      .toMatchObject({ status: 'unreachable', reason: expect.stringMatching(/different bucket/) })
    expect(await client(withAsgardex, 'not an address').verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable', address: 'not an address' })
  })

  it('keeps an answer for ten minutes and a failure for one', async () => {
    const clock = { t: 0 }
    const kept = client(withAsgardex, BASE, clock)
    await kept.verdictFor(ASGARDEX)
    clock.t = 9 * 60_000
    await kept.verdictFor(ASGARDEX)
    expect(kept.asked).toHaveLength(2)
    clock.t = 10 * 60_000
    await kept.verdictFor(ASGARDEX)
    expect(kept.asked).toHaveLength(4)

    const failing = client({ [`${BASE}/provider.json`]: { kind: 'failed', reason: 'down' } }, BASE, clock)
    await failing.verdictFor(ASGARDEX)
    await failing.verdictFor(ASGARDEX)
    expect(failing.asked).toHaveLength(1)
    clock.t += 60_000
    await failing.verdictFor(ASGARDEX)
    expect(failing.asked).toHaveLength(2)
  })

  it('keeps a failure for a minute from when it arrived, so a fetch that waited long for a tunnel is not asked again at once', async () => {
    const clock = { t: 0 }
    const release: Array<() => void> = []
    let asked = 0
    const { verdictFor } = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      now: () => clock.t,
      fetchJson: async () => { asked += 1; await new Promise<void>((resolve) => { release.push(resolve) }); return { kind: 'failed', reason: 'did not answer' } }
    })
    const first = verdictFor(ASGARDEX)
    clock.t = 100_000
    release.shift()?.()
    expect(await first).toMatchObject({ status: 'unreachable' })

    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
    expect(asked, 'the failure that has just arrived answers the next ask').toBe(1)

    clock.t = 100_000 + 60_000
    const third = verdictFor(ASGARDEX)
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(asked, 'a minute after it arrived it is asked again').toBe(2)
    release.shift()?.()
    await third
  })

  describe('on a slow route', () => {
    const nym = new RouteMeter(TUNNEL_PROFILE)
    nym.markUp()
    const late = (reason = 'did not answer'): FetchedJson => ({ kind: 'failed', reason, transient: true, route: nym })

    function slowClient (answers: Array<() => FetchedJson>, clock = { t: 0 }) {
      const pauses: number[] = []
      let asked = 0
      const { verdictFor } = createScoreProviderClient({
        providerAddress: () => BASE,
        isDevEthName: () => false,
        now: () => clock.t,
        sleep: async (ms) => { pauses.push(ms); clock.t += ms },
        fetchJson: async (url) => {
          asked += 1
          const next = answers[Math.min(asked - 1, answers.length - 1)]!
          return url.endsWith('provider.json') ? next() : (withAsgardex[url] ?? { kind: 'missing' })
        }
      })
      return { verdictFor, pauses, asked: () => asked }
    }

    it('asks again, after a pause the route sets, while a file fails for want of an answer, and gives the verdict the later ask brings', async () => {
      const { verdictFor, pauses, asked } = slowClient([() => late(), () => late(), () => ok(DESCRIPTOR)])
      expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged' })
      expect(pauses).toEqual([nym.wait(2_000), nym.wait(2_000) * 2])
      expect(asked()).toBeGreaterThanOrEqual(3)
    })

    it('stops asking after a few tries, and says how soon to try again, later than on a direct connection', async () => {
      const clock = { t: 0 }
      const { verdictFor } = slowClient([() => late()], clock)
      const verdict = await verdictFor(ASGARDEX)
      expect(verdict).toMatchObject({ status: 'unreachable', retryMs: nym.wait(30_000) })
      expect(nym.wait(30_000)).toBeGreaterThan(DIRECT_ROUTE.wait(30_000))
    })

    it('keeps the failure only a few seconds, not a minute: an ask just after it gets it, a later one goes to the provider, because the route may have come up', async () => {
      const clock = { t: 0 }
      const { verdictFor, asked } = slowClient([() => late(), () => late(), () => late(), () => late(), () => ok(DESCRIPTOR)], clock)
      expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
      const afterFirst = asked()
      expect(await verdictFor(ASGARDEX), 'asked again at once, it is told what the lookup ended with').toMatchObject({ status: 'unreachable' })
      expect(asked()).toBe(afterFirst)
      clock.t += 11_000
      expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged' })
      expect(asked()).toBeGreaterThan(afterFirst)
    })

    it('never asks again for a file that cannot be read however often it is asked', async () => {
      const { verdictFor, asked } = slowClient([() => ({ kind: 'failed', reason: 'is not JSON', route: nym })])
      expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable', reason: 'is not JSON' })
      expect(asked()).toBe(1)
      expect((await verdictFor(ASGARDEX) as { retryMs?: number }).retryMs).toBeUndefined()
    })

    it('answers pending while the lookup carries on, instead of a failure', async () => {
      let release: (() => void) | undefined
      const held = createScoreProviderClient({
        providerAddress: () => BASE,
        isDevEthName: () => false,
        fetchJson: async () => { await new Promise<void>((resolve) => { release = resolve }); return ok(DESCRIPTOR) }
      })
      expect(await held.verdictFor(ASGARDEX, 5)).toEqual({ status: 'pending', address: BASE })
      release?.()
    })
  })

  it('keeps the judged level a provider gave while a later ask cannot reach it, and takes a changed answer at once', async () => {
    const clock = { t: 0 }
    const files: Record<string, FetchedJson> = { ...withAsgardex }
    const provider = fakeProvider(files)
    const { verdictFor } = createScoreProviderClient({ providerAddress: () => BASE, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged' })

    delete files[`${BASE}/provider.json`]
    files[`${BASE}/website/4c.json`] = { kind: 'failed', reason: 'down' }
    clock.t = 11 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 } } })
    clock.t = 40 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged' })

    files[`${BASE}/provider.json`] = ok(DESCRIPTOR)
    files[`${BASE}/website/4c.json`] = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: '4c', entries: [{ ...EVALUATION, trustlessity: { level: 2 } }] })
    clock.t = 52 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 2 } } })

    files[`${BASE}/website/4c.json`] = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: '4c', entries: [] })
    clock.t = 64 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'no-score' })
  })

  it('keeps a judged level through a lookup still under way, not only through a failed one', async () => {
    const clock = { t: 0 }
    let hold: (() => void) | undefined
    let slow = false
    const { verdictFor } = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      now: () => clock.t,
      fetchJson: async (url) => {
        if (slow) await new Promise<void>((resolve) => { hold = resolve })
        return withAsgardex[url] ?? { kind: 'missing' }
      }
    })
    expect(await verdictFor(ASGARDEX, 50)).toMatchObject({ status: 'judged' })
    slow = true
    clock.t = 11 * 60_000
    expect(await verdictFor(ASGARDEX, 10)).toMatchObject({ status: 'judged' })
    hold?.()
  })

  it('keeps nothing across a changed provider, a page never judged, or a provider turned off', async () => {
    const clock = { t: 0 }
    let address = BASE
    const files: Record<string, FetchedJson> = { ...withAsgardex }
    const provider = fakeProvider(files)
    const { verdictFor } = createScoreProviderClient({ providerAddress: () => address, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    await verdictFor(ASGARDEX)
    const other = 'http://127.0.0.1:7861/score'
    address = other
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable', address: other })
    address = '  '
    expect(await verdictFor(ASGARDEX)).toEqual({ status: 'off' })
    address = BASE
    delete files[`${BASE}/provider.json`]
    clock.t = 11 * 60_000
    expect(await verdictFor('sha256:' + '0'.repeat(64))).toMatchObject({ status: 'unreachable' })
  })

  it('forgets what it kept when told to', async () => {
    const clock = { t: 0 }
    const files: Record<string, FetchedJson> = { ...withAsgardex }
    const provider = fakeProvider(files)
    const { verdictFor, forget } = createScoreProviderClient({ providerAddress: () => BASE, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    await verdictFor(ASGARDEX)
    forget()
    delete files[`${BASE}/provider.json`]
    clock.t = 11 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
  })

  it('does not keep a verdict whose lookup was still running when it was told to forget', async () => {
    const clock = { t: 0 }
    let release: (() => void) | undefined
    let hold = false
    const files: Record<string, FetchedJson> = { ...withAsgardex }
    const { verdictFor, forget } = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      now: () => clock.t,
      fetchJson: async (url) => {
        if (hold) await new Promise<void>((resolve) => { release = resolve })
        return files[url] ?? { kind: 'missing' }
      }
    })
    hold = true
    const running = verdictFor(ASGARDEX)
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    forget()
    release?.()
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    release?.()
    expect(await running).toMatchObject({ status: 'judged' })
    hold = false
    delete files[`${BASE}/provider.json`]
    clock.t = 11 * 60_000
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
  })

  it('keeps a routed app\'s judged level apart from a direct lookup\'s', async () => {
    const clock = { t: 0 }
    const files: Record<string, FetchedJson> = { ...withAsgardex }
    const provider = fakeProvider(files)
    const { verdictFor } = createScoreProviderClient({ providerAddress: () => BASE, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    await verdictFor(ASGARDEX, undefined, 'https://routed.eth')
    delete files[`${BASE}/provider.json`]
    clock.t = 11 * 60_000
    expect(await verdictFor(ASGARDEX, undefined, 'https://routed.eth')).toMatchObject({ status: 'judged' })
    expect(await verdictFor(ASGARDEX)).toMatchObject({ status: 'unreachable' })
  })

  it('shares one fetch between lookups made while it is in flight', async () => {
    const { verdictFor, asked } = client(withAsgardex)
    await Promise.all([verdictFor(ASGARDEX), verdictFor(ASGARDEX), verdictFor(ASGARDEX)])
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/website/4c.json`])
  })
})

describe('providerName', () => {
  function named (files: Record<string, FetchedJson>, address: string): Promise<string | undefined> {
    const provider = fakeProvider(files)
    return createScoreProviderClient({ providerAddress: () => address, isDevEthName: () => false, fetchJson: provider.fetchJson }).providerName()
  }

  it('is the name the provider gives itself, undefined with none chosen, and its address when the description cannot be read', async () => {
    expect(await named(withAsgardex, BASE)).toBe('Test provider')
    expect(await named(withAsgardex, '  ')).toBeUndefined()
    expect(await named({}, BASE)).toBe(BASE)
    expect(await named({ [`${BASE}/provider.json`]: { kind: 'failed', reason: 'down' } }, BASE)).toBe(BASE)
    expect(await named({ [`${BASE}/provider.json`]: ok({ standard: 'other' }) }, BASE)).toBe(BASE)
  })
})

describe('the connection of an installed integration', () => {
  const PINNED = 'sha256:' + 'ab'.repeat(32)
  const PINNED_BUCKET = bucketOf(PINNED, 2)
  const connection = (level: number): FetchedJson => ok({
    standard: SCORE_STANDARD,
    subject: 'connection',
    bucket: PINNED_BUCKET,
    entries: [{ id: PINNED, name: 'Bitcoin node', evaluated: '2026-10-03', trustlessity: { level } }]
  })
  const withConnection = (level: number): Record<string, FetchedJson> => ({ [`${BASE}/provider.json`]: ok(DESCRIPTOR), [`${BASE}/connection/${PINNED_BUCKET}.json`]: connection(level) })

  function connectionClient (files: Record<string, FetchedJson>, clock = { t: 0 }) {
    const provider = fakeProvider(files)
    const made = createScoreProviderClient({ providerAddress: () => BASE, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    return { ...made, asked: provider.asked, clock }
  }

  it('reads the connection bucket of the identifier, after the description, and no website bucket', async () => {
    const { connectionVerdictFor, asked } = connectionClient(withConnection(2))
    expect(await connectionVerdictFor(PINNED)).toMatchObject({ status: 'judged', provider: { name: 'Test provider', address: BASE }, evaluation: { id: PINNED, trustlessity: { level: 2, privacy: false } } })
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/connection/${PINNED_BUCKET}.json`])
  })

  it('asks only for the bucket, never the identifier', async () => {
    const { connectionVerdictFor, asked } = connectionClient(withConnection(2))
    await connectionVerdictFor(PINNED)
    expect(asked.some((url) => url.includes(PINNED.slice(7)))).toBe(false)
  })

  it('reports no score for a bucket the provider lacks, and unreachable for one it served wrongly', async () => {
    expect(await connectionClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR) }).connectionVerdictFor(PINNED)).toEqual({ status: 'no-score', provider: { name: 'Test provider', address: BASE } })
    const website = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: PINNED_BUCKET, entries: [] })
    expect(await connectionClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR), [`${BASE}/connection/${PINNED_BUCKET}.json`]: website }).connectionVerdictFor(PINNED))
      .toMatchObject({ status: 'unreachable', reason: expect.stringMatching(/different bucket/) })
  })

  it('keeps a connection rating through more page lookups than the page cache holds', async () => {
    const { connectionVerdictFor, connectionSettled, verdictFor } = connectionClient({ ...withConnection(2), [`${BASE}/website/${bucketOf(ASGARDEX, 2)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(ASGARDEX, 2), entries: [] }) })
    await connectionVerdictFor(PINNED)
    for (let i = 0; i < 300; i += 1) await verdictFor(`sha256:${i.toString(16).padStart(64, '0')}`)
    expect(connectionSettled(PINNED)).toMatchObject({ status: 'judged' })
  })

  it('asks nobody about no identifier, and nobody when no provider is set', async () => {
    const { connectionVerdictFor, asked } = connectionClient(withConnection(2))
    expect(await connectionVerdictFor(undefined)).toEqual({ status: 'not-assessable', address: BASE })
    expect(asked).toEqual([])
    const off = createScoreProviderClient({ providerAddress: () => ' ', isDevEthName: () => false, fetchJson: async () => ({ kind: 'missing' }) })
    expect(await off.connectionVerdictFor(PINNED)).toEqual({ status: 'off' })
  })

  it('shares the description and its cache with the website lookups, but keeps the two subjects apart for one identifier', async () => {
    const files: Record<string, FetchedJson> = {
      ...withConnection(1),
      [`${BASE}/website/${PINNED_BUCKET}.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: PINNED_BUCKET, entries: [{ id: PINNED, name: 'Site', evaluated: '2026-10-03', trustlessity: { level: 4 } }] })
    }
    const { connectionVerdictFor, verdictFor, asked } = connectionClient(files)
    expect(await verdictFor(PINNED)).toMatchObject({ evaluation: { trustlessity: { level: 4 } } })
    expect(await connectionVerdictFor(PINNED)).toMatchObject({ evaluation: { trustlessity: { level: 1 } } })
    expect(asked.filter((url) => url.endsWith('provider.json'))).toHaveLength(1)
    expect(asked).toHaveLength(3)
  })

  it('keeps what the provider last settled while it cannot be asked, and shows it without asking', async () => {
    const files = withConnection(2)
    const { connectionVerdictFor, connectionSettled, clock } = connectionClient(files)
    expect(connectionSettled(PINNED)).toBeUndefined()
    await connectionVerdictFor(PINNED)
    expect(connectionSettled(PINNED)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 2 } } })
    files[`${BASE}/provider.json`] = { kind: 'failed', reason: 'down' }
    clock.t = 11 * 60_000
    expect(await connectionVerdictFor(PINNED)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 2 } } })
    files[`${BASE}/provider.json`] = ok(DESCRIPTOR)
    files[`${BASE}/connection/${PINNED_BUCKET}.json`] = connection(1)
    clock.t = 22 * 60_000
    await connectionVerdictFor(PINNED)
    expect(connectionSettled(PINNED)).toMatchObject({ evaluation: { trustlessity: { level: 1 } } })
  })

  it('forgets what it settled when asked to forget', async () => {
    const { connectionVerdictFor, connectionSettled, forget } = connectionClient(withConnection(3))
    await connectionVerdictFor(PINNED)
    expect(connectionSettled(PINNED)).toMatchObject({ status: 'judged' })
    forget()
    expect(connectionSettled(PINNED)).toBeUndefined()
  })
})

/** More than the built-in rows Orivon ships. */
const BUILT_INS_ROOM = 256

describe('one integration', () => {
  const HEX = 'ab'.repeat(32)
  const PINNED: IntegrationIdentity = { kind: 'pinned', bundleHash: `sha256:${HEX}`, declarationId: 'swap-quotes' }
  const PINNED_ID = `integration:${HEX}#swap-quotes`
  const bucket = (id: string): string => bucketOf(id, 2)
  const file = (id: string, entry: Record<string, unknown>): FetchedJson => ok({ standard: SCORE_STANDARD, subject: 'integration', bucket: bucket(id), entries: [{ id, name: 'Quotes', evaluated: '2026-11-05', ...entry }] })
  const withIntegration = (id: string, entry: Record<string, unknown> = { trustlessity: { level: 3 } }): Record<string, FetchedJson> => ({ [`${BASE}/provider.json`]: ok(DESCRIPTOR), [`${BASE}/integration/${bucket(id)}.json`]: file(id, entry) })

  function integrationClient (files: Record<string, FetchedJson>, clock = { t: 0 }) {
    const provider = fakeProvider(files)
    const made = createScoreProviderClient({ providerAddress: () => BASE, isDevEthName: () => false, fetchJson: provider.fetchJson, now: () => clock.t })
    return { ...made, asked: provider.asked, clock }
  }

  it('reads the integration bucket of the identifier, after the description, and no other subject\'s', async () => {
    const { integrationVerdictFor, asked } = integrationClient(withIntegration(PINNED_ID))
    expect(await integrationVerdictFor(PINNED)).toMatchObject({ status: 'judged', provider: { name: 'Test provider', address: BASE }, evaluation: { id: PINNED_ID, trustlessity: { level: 3, privacy: false } } })
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/integration/${bucket(PINNED_ID)}.json`])
  })

  it('asks only for the bucket, never the identifier', async () => {
    const { integrationVerdictFor, asked } = integrationClient(withIntegration(PINNED_ID))
    await integrationVerdictFor(PINNED)
    expect(asked.some((url) => url.includes(HEX) || url.includes('swap-quotes'))).toBe(false)
  })

  it.each([
    ['a file pinned by its own hash', { kind: 'file', hash: HEX } as const, `sha256:${HEX}`],
    ['an integration that is only data', { kind: 'declaration', hash: HEX } as const, `integration:decl:${HEX}`],
    ['an integration Orivon ships', { kind: 'builtin', rowId: 'builtin:ethfs' } as const, 'integration:builtin:ethfs']
  ])('files %s under its own identifier, and finds the verdict there', async (_what, identity, id) => {
    const { integrationVerdictFor, asked } = integrationClient(withIntegration(id, { trustlessity: { level: 4, privacy: true } }))
    expect(await integrationVerdictFor(identity)).toMatchObject({ status: 'judged', evaluation: { id, trustlessity: { level: 4, privacy: true } } })
    expect(asked[1]).toBe(`${BASE}/integration/${bucket(id)}.json`)
  })

  it('reads the warnings, the Security level and the mark of the evaluation, and none of the names, operations or connections', async () => {
    const entry = {
      trustlessity: { level: 2 },
      warnings: [{ kind: 'malware', note: 'it reads keys' }],
      security: { level: 1, note: 'unsandboxed' },
      mark: 'audited',
      names: ['quotes.eth'],
      operations: [{ name: 'swap', trustlessity: { level: 1 } }],
      connections: [{ name: 'rpc', trustlessity: { level: 1 } }]
    }
    const verdict = await integrationClient(withIntegration(PINNED_ID, entry)).integrationVerdictFor(PINNED)
    expect(verdict).toMatchObject({ status: 'judged', evaluation: { warnings: [{ kind: 'malware', note: 'it reads keys' }], security: { level: 1, note: 'unsandboxed' }, mark: 'audited', names: [], operations: [], connections: [] } })
  })

  it('reports no score for a bucket the provider lacks, and unreachable for one it served for another subject', async () => {
    expect(await integrationClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR) }).integrationVerdictFor(PINNED)).toEqual({ status: 'no-score', provider: { name: 'Test provider', address: BASE } })
    const website = ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucket(PINNED_ID), entries: [] })
    expect(await integrationClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR), [`${BASE}/integration/${bucket(PINNED_ID)}.json`]: website }).integrationVerdictFor(PINNED))
      .toMatchObject({ status: 'unreachable', reason: expect.stringMatching(/different bucket/) })
  })

  it('asks nobody about an identity none of whose forms is well formed, nor about none, and nobody when no provider is set', async () => {
    const { integrationVerdictFor, integrationSettled, asked } = integrationClient(withIntegration(PINNED_ID))
    const broken: IntegrationIdentity = { kind: 'pinned', bundleHash: `sha256:${HEX}`, declarationId: 'Swap Quotes' }
    expect(await integrationVerdictFor(undefined)).toEqual({ status: 'not-assessable', address: BASE })
    expect(await integrationVerdictFor(broken)).toEqual({ status: 'not-assessable', address: BASE })
    expect(integrationSettled(broken)).toBeUndefined()
    expect(asked).toEqual([])
    const off = createScoreProviderClient({ providerAddress: () => ' ', isDevEthName: () => false, fetchJson: async () => ({ kind: 'missing' }) })
    expect(await off.integrationVerdictFor(PINNED)).toEqual({ status: 'off' })
  })

  it('shares the description and its cache with the other subjects, but keeps the three apart for one identifier', async () => {
    const id = `sha256:${HEX}`
    const files: Record<string, FetchedJson> = {
      ...withIntegration(id, { trustlessity: { level: 2 } }),
      [`${BASE}/website/${bucket(id)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'website', bucket: bucket(id), entries: [{ id, name: 'Site', evaluated: '2026-10-03', trustlessity: { level: 4 } }] }),
      [`${BASE}/connection/${bucket(id)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'connection', bucket: bucket(id), entries: [{ id, name: 'Node', evaluated: '2026-10-03', trustlessity: { level: 1 } }] })
    }
    const { integrationVerdictFor, verdictFor, connectionVerdictFor, integrationSettled, connectionSettled, asked } = integrationClient(files)
    const file: IntegrationIdentity = { kind: 'file', hash: HEX }
    expect(await verdictFor(id)).toMatchObject({ evaluation: { trustlessity: { level: 4 } } })
    expect(await connectionVerdictFor(id)).toMatchObject({ evaluation: { trustlessity: { level: 1 } } })
    expect(await integrationVerdictFor(file)).toMatchObject({ evaluation: { trustlessity: { level: 2 } } })
    expect(integrationSettled(file)).toMatchObject({ evaluation: { trustlessity: { level: 2 } } })
    expect(connectionSettled(id)).toMatchObject({ evaluation: { trustlessity: { level: 1 } } })
    expect(asked.filter((url) => url.endsWith('provider.json'))).toHaveLength(1)
    expect(asked).toHaveLength(4)
  })

  it('keeps an integration\'s settled verdict through more page and connection lookups than their maps hold, in a map of its own', async () => {
    const { integrationVerdictFor, integrationSettled, verdictFor, connectionVerdictFor } = integrationClient(withIntegration(PINNED_ID))
    await integrationVerdictFor(PINNED)
    for (let i = 0; i < 300; i += 1) {
      const id = `sha256:${i.toString(16).padStart(64, '0')}`
      await verdictFor(id)
      await connectionVerdictFor(id)
    }
    expect(integrationSettled(PINNED)).toMatchObject({ status: 'judged' })
  })

  it('remembers the verdicts of more integrations than a profile can hold rows, the oldest first to go past that, apart from the 64 a connection map holds', async () => {
    const kept = SETTLED_KEPT.integration
    // A list asks for every row on each redraw: a map smaller than the list evicts a row the list is about to ask for again.
    expect(kept).toBeGreaterThan(MAX_ROWS + BUILT_INS_ROOM)
    const files: Record<string, FetchedJson> = { [`${BASE}/provider.json`]: ok(DESCRIPTOR) }
    const hashes = Array.from({ length: kept + 1 }, (_, i) => i.toString(16).padStart(64, '0'))
    const entries = new Map<string, unknown[]>()
    for (const hash of hashes) {
      const id = `integration:decl:${hash}`
      entries.set(bucket(id), [...entries.get(bucket(id)) ?? [], { id, name: 'Quotes', evaluated: '2026-11-05', trustlessity: { level: 2 } }])
    }
    for (const [name, listed] of entries) files[`${BASE}/integration/${name}.json`] = ok({ standard: SCORE_STANDARD, subject: 'integration', bucket: name, entries: listed })
    const { integrationVerdictFor, integrationSettled } = integrationClient(files)
    for (const hash of hashes) await integrationVerdictFor({ kind: 'declaration', hash })
    const settled = hashes.map((hash) => integrationSettled({ kind: 'declaration', hash })?.status)
    expect(settled.filter((status) => status === 'judged')).toHaveLength(kept)
    expect(settled[0]).toBeUndefined()
    expect(settled[kept]).toBe('judged')
    expect(settled[MAX_ROWS + BUILT_INS_ROOM]).toBe('judged')
  })

  describe('integrationPending: the provider has yet to answer for the integration for the first time', () => {
    /** A client whose bucket files wait between `hold()` and `release()`. */
    function heldClient (files: Record<string, FetchedJson>) {
      let gate: Promise<void> | undefined
      let open = (): void => {}
      const client = createScoreProviderClient({
        providerAddress: () => BASE,
        isDevEthName: () => false,
        fetchJson: async (url) => { if (gate !== undefined && !url.endsWith('provider.json')) await gate; return files[url] ?? { kind: 'missing' } },
        now: () => 0
      })
      return {
        client,
        hold: () => { gate = new Promise<void>((resolve) => { open = resolve }) },
        release: () => { open(); gate = undefined }
      }
    }
    const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

    it('is true while the first lookup waits, and false once it settled, found no score or could not be answered', async () => {
      const found = heldClient(withIntegration(PINNED_ID))
      expect(found.client.integrationPending(PINNED)).toBe(false)
      found.hold()
      const asking = found.client.integrationVerdictFor(PINNED)
      await flush()
      expect(found.client.integrationPending(PINNED)).toBe(true)
      found.release()
      await asking
      expect(found.client.integrationPending(PINNED)).toBe(false)
      expect(found.client.integrationSettled(PINNED)).toMatchObject({ status: 'judged' })

      const none = heldClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR) })
      none.hold()
      const askingNone = none.client.integrationVerdictFor(PINNED)
      await flush()
      expect(none.client.integrationPending(PINNED)).toBe(true)
      none.release()
      await askingNone
      expect(none.client.integrationPending(PINNED)).toBe(false)

      const down = heldClient({ ...withIntegration(PINNED_ID), [`${BASE}/integration/${bucket(PINNED_ID)}.json`]: { kind: 'failed', reason: 'down' } })
      down.hold()
      const askingDown = down.client.integrationVerdictFor(PINNED)
      await flush()
      expect(down.client.integrationPending(PINNED)).toBe(true)
      down.release()
      expect(await askingDown).toMatchObject({ status: 'unreachable' })
      expect(down.client.integrationPending(PINNED)).toBe(false)
    })

    it('is false while a settled verdict is asked for again, since that one still stands', async () => {
      const files = withIntegration(PINNED_ID)
      const clock = { t: 0 }
      const client = createScoreProviderClient({
        providerAddress: () => BASE,
        isDevEthName: () => false,
        fetchJson: async (url) => { if (url.includes('/integration/') && clock.t > 0) await new Promise<void>(() => {}); return files[url] ?? { kind: 'missing' } },
        now: () => clock.t
      })
      await client.integrationVerdictFor(PINNED)
      clock.t = 11 * 60_000
      void client.integrationVerdictFor(PINNED)
      await flush()
      expect(client.integrationSettled(PINNED)).toMatchObject({ status: 'judged' })
      expect(client.integrationPending(PINNED)).toBe(false)
    })

    it('is false while a failure is asked for again: the provider has answered, with no answer', async () => {
      const files: Record<string, FetchedJson> = { ...withIntegration(PINNED_ID), [`${BASE}/integration/${bucket(PINNED_ID)}.json`]: { kind: 'failed', reason: 'down' } }
      const clock = { t: 0 }
      let hold = false
      const client = createScoreProviderClient({
        providerAddress: () => BASE,
        isDevEthName: () => false,
        fetchJson: async (url) => { if (hold && url.includes('/integration/')) await new Promise<void>(() => {}); return files[url] ?? { kind: 'missing' } },
        now: () => clock.t
      })
      expect(await client.integrationVerdictFor(PINNED)).toMatchObject({ status: 'unreachable' })
      hold = true
      clock.t = 61_000
      void client.integrationVerdictFor(PINNED)
      await flush()
      expect(client.integrationPending(PINNED)).toBe(false)
    })

    it('is for that integration alone, and false after forget though the lookup was under way', async () => {
      const held = heldClient(withIntegration(PINNED_ID))
      held.hold()
      const asking = held.client.integrationVerdictFor(PINNED)
      await flush()
      expect(held.client.integrationPending({ kind: 'declaration', hash: 'ab'.repeat(32) })).toBe(false)
      held.client.forget()
      expect(held.client.integrationPending(PINNED)).toBe(false)
      held.release()
      await asking
      expect(held.client.integrationPending(PINNED)).toBe(false)
      expect(held.client.integrationSettled(PINNED)).toBeUndefined()
    })

    it('is false for an integration whose page lookup waits: the subject keeps them apart', async () => {
      const held = heldClient({ ...withIntegration(PINNED_ID), ...withAsgardex })
      held.hold()
      const asking = held.client.verdictFor(ASGARDEX)
      await flush()
      expect(held.client.integrationPending(PINNED)).toBe(false)
      held.release()
      await asking
    })
  })

  it('keeps what the provider last settled while it cannot be asked, and replaces it by the next answer', async () => {
    const files = withIntegration(PINNED_ID)
    const { integrationVerdictFor, integrationSettled, clock } = integrationClient(files)
    expect(integrationSettled(PINNED)).toBeUndefined()
    await integrationVerdictFor(PINNED)
    files[`${BASE}/provider.json`] = { kind: 'failed', reason: 'down' }
    clock.t = 11 * 60_000
    expect(await integrationVerdictFor(PINNED)).toMatchObject({ status: 'judged', evaluation: { trustlessity: { level: 3 } } })
    files[`${BASE}/provider.json`] = ok(DESCRIPTOR)
    files[`${BASE}/integration/${bucket(PINNED_ID)}.json`] = file(PINNED_ID, { trustlessity: { level: 1 } })
    clock.t = 22 * 60_000
    await integrationVerdictFor(PINNED)
    expect(integrationSettled(PINNED)).toMatchObject({ evaluation: { trustlessity: { level: 1 } } })
  })

  it('keeps an answer for ten minutes and a failure for one, so a fetch that failed is asked for again soon after', async () => {
    const files = withIntegration(PINNED_ID)
    files[`${BASE}/integration/${bucket(PINNED_ID)}.json`] = { kind: 'failed', reason: 'down' }
    const { integrationVerdictFor, asked, clock } = integrationClient(files)
    expect(await integrationVerdictFor(PINNED)).toMatchObject({ status: 'unreachable' })
    const bucketUrl = `${BASE}/integration/${bucket(PINNED_ID)}.json`
    await integrationVerdictFor(PINNED)
    expect(asked.filter((url) => url === bucketUrl)).toHaveLength(1)
    files[`${BASE}/integration/${bucket(PINNED_ID)}.json`] = file(PINNED_ID, { trustlessity: { level: 3 } })
    clock.t = 61_000
    expect(await integrationVerdictFor(PINNED)).toMatchObject({ status: 'judged' })
    expect(asked.filter((url) => url === bucketUrl)).toHaveLength(2)
    clock.t = 61_000 + 9 * 60_000
    await integrationVerdictFor(PINNED)
    expect(asked.filter((url) => url === bucketUrl)).toHaveLength(2)
    clock.t = 61_000 + 11 * 60_000
    await integrationVerdictFor(PINNED)
    expect(asked.filter((url) => url === bucketUrl)).toHaveLength(3)
  })

  it('does not wait past waitMs and carries the lookup on, so the next ask finds the answer', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const files = withIntegration(PINNED_ID)
    const made = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      fetchJson: async (url) => { if (url.includes('/integration/')) await gate; return files[url] ?? { kind: 'missing' } }
    })
    expect(await made.integrationVerdictFor(PINNED, 5)).toEqual({ status: 'pending', address: BASE })
    release?.()
    expect(await made.integrationVerdictFor(PINNED)).toMatchObject({ status: 'judged' })
    expect(made.integrationSettled(PINNED)).toMatchObject({ status: 'judged' })
  })

  it('forgets what it settled when asked to forget', async () => {
    const { integrationVerdictFor, integrationSettled, forget } = integrationClient(withIntegration(PINNED_ID))
    await integrationVerdictFor(PINNED)
    expect(integrationSettled(PINNED)).toMatchObject({ status: 'judged' })
    forget()
    expect(integrationSettled(PINNED)).toBeUndefined()
  })
})
