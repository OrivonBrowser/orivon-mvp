import { describe, expect, it, vi } from 'vitest'
import { MAIN_ACCOUNT_LABEL } from '../account/book.js'
import { FIRST_RUN_WAIT_MS, NEEDS_SETUP_ID, NEEDS_SETUP_WORDS, STORAGE_FAILED_WORDS, answerAfterFirstRun, reportFirstRun, runFirst } from '../account/first-run.js'
import { HARDHAT, fakeSecrets, rig } from './harness.js'

describe('the first run of the Account', () => {
  it('makes one sealed account the first time, and makes none the second', async () => {
    const { book, provider, store } = rig()
    expect(await runFirst({ book, provider })).toBe('created')
    const [account] = await store.list()
    expect(account).toMatchObject({ label: MAIN_ACCOUNT_LABEL, backedUp: false })
    expect(await runFirst({ book, provider })).toBe('existing')
    expect(await store.list()).toHaveLength(1)
  })

  it('makes none and says it needs setup when nothing can seal a phrase', async () => {
    const { book, provider, store } = rig({ secrets: fakeSecrets(false) })
    expect(await runFirst({ book, provider })).toBe('needs-setup')
    expect(await store.list()).toEqual([])
    expect(NEEDS_SETUP_WORDS).toBe('Needs setup: no OS keyring')
    expect(NEEDS_SETUP_WORDS.length).toBeLessThanOrEqual(80)
  })

  it('makes no account in a private window, whose secrets seal nothing: available() is false and encrypt refuses, even if the answer to available() were yes', async () => {
    // The broker answers a private session so (`src/broker/tests/secrets-lent-seed.test.ts`): the Account's host there cannot keep a phrase, so its empty book stays empty.
    const sealsNothing = fakeSecrets(false)
    const book = rig({ secrets: sealsNothing })
    expect(await runFirst({ book: book.book, provider: book.provider })).toBe('needs-setup')
    const stale = rig({ secrets: Object.assign(fakeSecrets(false), { available: async () => await Promise.resolve(true) }) })
    expect(await runFirst({ book: stale.book, provider: stale.provider })).toBe('needs-setup')
    expect(await stale.store.list()).toEqual([])
    expect(stale.secrets.sealed).toEqual([])
  })

  it('keeps a test build\'s phrase in memory instead, sealing nothing and writing nothing', async () => {
    const { book, provider, store, secrets, call } = rig({ secrets: fakeSecrets(false) })
    expect(await runFirst({ book, provider, testPhrase: HARDHAT })).toBe('test-account')
    expect(await store.list()).toEqual([])
    expect(secrets.sealed).toEqual([])
    expect((await call('accountList'))[0]).toMatchObject({ label: MAIN_ACCOUNT_LABEL, state: 'ready' })
  })

  it('falls through to the ordinary run for a test phrase that is no phrase', async () => {
    const { book, provider } = rig()
    expect(await runFirst({ book, provider, testPhrase: 'junk' })).toBe('created')
  })
})

describe('what the first run tells the browser', () => {
  const said = (outcome: Parameters<typeof reportFirstRun>[0]): Array<[string, string | undefined]> => {
    const reports: Array<[string, string | undefined]> = []
    reportFirstRun(outcome, (id, words) => { reports.push([id, words]) })
    return reports
  }

  it('reports needs setup three times, which is what makes the browser read it as standing', () => {
    expect(said('needs-setup')).toEqual(Array.from({ length: 3 }, () => [NEEDS_SETUP_ID, NEEDS_SETUP_WORDS]))
    expect(said('failed')).toEqual(Array.from({ length: 3 }, () => [NEEDS_SETUP_ID, STORAGE_FAILED_WORDS]))
    expect(STORAGE_FAILED_WORDS.length).toBeLessThanOrEqual(80)
  })

  it('clears the report once the run made or found an account', () => {
    for (const outcome of ['created', 'existing', 'test-account'] as const) expect(said(outcome)).toEqual([[NEEDS_SETUP_ID, undefined]])
  })
})


describe('the Account\'s list while its first run is under way', () => {
  it('answers with the account the first run made, though the browser asked before it was made', async () => {
    const { book, provider, store } = rig()
    const list = async (): Promise<number> => (await store.list()).length
    const firstRun = runFirst({ book, provider })
    const asked = answerAfterFirstRun(list, firstRun)()
    expect(await asked).toBe(1)
    expect(await answerAfterFirstRun(list, firstRun)()).toBe(1)
  })

  it('answers after a bounded wait when the first run never ends, and after a first run that failed', async () => {
    vi.useFakeTimers()
    try {
      const stuck = answerAfterFirstRun(async () => 'listed', new Promise<never>(() => {}))()
      await vi.advanceTimersByTimeAsync(FIRST_RUN_WAIT_MS - 1)
      let answered = false
      void stuck.then(() => { answered = true })
      await vi.advanceTimersByTimeAsync(0)
      expect(answered).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await stuck).toBe('listed')
    } finally {
      vi.useRealTimers()
    }
    expect(await answerAfterFirstRun(async () => 'listed', Promise.reject(new Error('the first run failed')))()).toBe('listed')
  })
})
