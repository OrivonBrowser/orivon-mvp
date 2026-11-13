// The host's one way to serve a scheme an integration claims: ask its row through main, hold the name to the row's own spelling, list the steps, and refuse what the row answers wrongly.
import { describe, expect, it } from 'vitest'
import { LoadProgress } from '../../resolution/progress.js'
import { ResolutionError } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { NoIntegrationNow, OpensOnlyFrom, createSchemeAnswerer } from '../scheme-answerer.js'
import { ProtocolCallFailed } from '../protocol-asker.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const MOUNTED = { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }

type Script = (ask: ProtocolAsk) => unknown

function harness (script: Script, claim: SchemeClaim | null = CLAIM) {
  const asked: ProtocolAsk[] = []
  const asker: ProtocolAsker = {
    ask: async (ask) => {
      asked.push(ask)
      const answer = script(ask)
      if (answer instanceof Error) throw answer
      return answer
    },
    reply: () => {},
    progress: () => {}
  }
  const answerer = createSchemeAnswerer({ asker, claimOf: (scheme) => claim !== null && scheme === claim.scheme ? claim : undefined, salt: 'ab'.repeat(32), served: () => undefined })
  return { answerer, asked }
}

const canonicalThen = (rest: Script): Script => (ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.toLowerCase(), refusal: null } : rest(ask)

describe('canonical', () => {
  it('asks the row of the scheme for the spelling of the name as written, on behalf of a load of it, and returns the name it gives', async () => {
    const { answerer, asked } = harness(() => ({ name: 'hello', refusal: null }))
    expect(await answerer.canonical('fixproto', 'Hello')).toBe('hello')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ row: 'p0123456789ab', scheme: 'fixproto', call: { fn: 'canonical', name: 'Hello' }, onBehalfOf: 'load of fixproto://hello', deadlineMs: 5_000 })
    expect(asked[0]?.partition).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('carries the row\'s refusal as its own words on an invalid-name error', async () => {
    const { answerer } = harness(() => ({ name: null, refusal: 'a name is a word of letters' }))
    const error = await answerer.canonical('fixproto', 'x1').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ResolutionError)
    expect(error).toMatchObject({ failure: 'invalid-name', said: 'a name is a word of letters', sourceFault: false })
    expect((error as Error).message).toContain('Fixture Protocol')
  })

  it('refuses a name no row is asked about, without asking', async () => {
    const { answerer, asked } = harness(() => ({ name: 'x', refusal: null }))
    for (const written of ['', 'a b', 'café', 'a/b', 'a'.repeat(254)]) await expect(answerer.canonical('fixproto', written)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toHaveLength(0)
  })

  it('says no integration is on for a scheme with no claim, and for one whose row main says is not the active one', async () => {
    const none = harness(() => ({}), null)
    await expect(none.answerer.canonical('fixproto', 'hello')).rejects.toBeInstanceOf(NoIntegrationNow)
    const denied = harness(() => new ProtocolCallFailed('denied', 'no'))
    await expect(denied.answerer.canonical('fixproto', 'hello')).rejects.toBeInstanceOf(NoIntegrationNow)
  })

  it('reads a call that failed as unavailable, and one the core refused as a fault of the source', async () => {
    for (const code of ['timeout', 'limit', 'unavailable', 'closed'] as const) {
      const { answerer } = harness(() => new ProtocolCallFailed(code, code))
      await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unavailable', sourceFault: false })
    }
    const { answerer } = harness(() => new ProtocolCallFailed('invalid', 'invalid'))
    await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses an answer that is not in the shape of one as a fault of the source', async () => {
    for (const answer of [null, 'hello', { name: 'a', refusal: 'b' }, { name: null, refusal: null }, { name: 'x'.repeat(254), refusal: null }]) {
      const { answerer } = harness(() => answer)
      await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    }
  })
})

describe('mount', () => {
  it('holds the name to the row\'s spelling, then mounts it, listing both steps under the integration\'s name', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED))
    const progress = new LoadProgress()
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, progress)
    expect(site.root).toEqual({ identity: 'fixproto:hello' })
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical', 'mount'])
    expect(asked[1]).toMatchObject({ onBehalfOf: 'load of fixproto://hello', call: { fn: 'mount', name: 'hello' }, deadlineMs: 30_000 })
    expect(asked[1]?.partition).toBe((asked[1]?.call as { partition: string }).partition)
    expect(asked[0]?.partition).toBe(asked[1]?.partition)
    const steps = progress.snapshot().steps
    expect(steps.map((step) => [step.stage, step.by, step.label, step.state])).toEqual([
      ['name', 'Fixture Protocol', 'Checking the address', 'done'],
      ['content', 'Fixture Protocol', 'Loading the content', 'done']
    ])
  })

  it('reads through the mount it made, in the same space and for the same load', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount'
      ? MOUNTED
      : { status: 200, headers: [], size: 3, bytes: new Uint8Array([1, 2, 3]), end: true }))
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
    const file = await site.open('/a', undefined, undefined, undefined, 'x=1')
    expect(file.size).toBe(3)
    const read = asked.find((ask) => ask.call.fn === 'read') as ProtocolAsk
    expect(read.call).toEqual({ fn: 'read', mountId: 'm1', path: '/a', query: 'x=1', offset: 0, length: 1024 * 1024 })
    expect(read.partition).toBe(asked[0]?.partition)
    expect(read.onBehalfOf).toBe('load of fixproto://hello')
  })

  it('gives a space the same key every time and another space another, as no key outlives the profile it was made for', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED))
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://b.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    const keys = asked.filter((ask) => ask.call.fn === 'mount').map((ask) => ask.partition)
    expect(keys[0]).toBe(keys[1])
    expect(new Set(keys).size).toBe(4)
  })

  it('refuses a name that is not the row\'s own spelling, and mounts nothing', async () => {
    const { answerer, asked } = harness(() => ({ name: 'hello', refusal: null }))
    const progress = new LoadProgress()
    await expect(answerer.mount('fixproto', 'hello-two', undefined, undefined, progress)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical'])
    expect(progress.snapshot().steps.map((step) => step.state)).toEqual(['failed'])
  })

  it('turns each problem a mount answers into the failure of its page, with the row\'s words on the error', async () => {
    const outcomes = [['not-found', 'not-found'], ['unavailable', 'unavailable'], ['unsupported', 'unsupported'], ['refused', 'unsupported']] as const
    for (const [problem, failure] of outcomes) {
      const { answerer } = harness(canonicalThen(() => ({ mountId: null, identity: null, problem, detail: `its ${problem} words` })))
      await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toMatchObject({ failure, said: `its ${problem} words`, sourceFault: false })
    }
  })

  it('refuses a mount answered with both an id and a problem, or neither, as a fault of the source', async () => {
    for (const answer of [{ mountId: 'm1', identity: null, problem: 'not-found', detail: null }, { mountId: null, identity: null, problem: null, detail: null }, { mountId: 'm 1', identity: null, problem: null, detail: null }]) {
      const { answerer } = harness(canonicalThen(() => answer))
      await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    }
  })

  it('says no integration is on when the scheme has no claim by the time it is mounted', async () => {
    const { answerer } = harness(() => ({}), null)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toBeInstanceOf(NoIntegrationNow)
  })

  it('keeps at most 8 calls to one row open at once', async () => {
    let open = 0
    let most = 0
    const releases: Array<() => void> = []
    const asker: ProtocolAsker = {
      ask: async (ask) => {
        if (ask.call.fn === 'canonical') return { name: 'hello', refusal: null }
        if (ask.call.fn === 'mount') return MOUNTED
        open++
        most = Math.max(most, open)
        await new Promise<void>((resolve) => { releases.push(resolve) })
        open--
        return { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }
      },
      reply: () => {},
      progress: () => {}
    }
    const answerer = createSchemeAnswerer({ asker, claimOf: () => CLAIM, served: () => undefined })
    const site = await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    const files = Array.from({ length: 12 }, (_, index) => site.open(`/f${String(index)}`))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(most).toBe(8)
    while (releases.length > 0) { releases.shift()?.(); await new Promise((resolve) => setTimeout(resolve, 5)) }
    await Promise.all(files)
  })
})

describe('a scheme held for one site\'s pages', () => {
  const HELD: SchemeClaim = { ...CLAIM, onlyFrom: 'fixa.eth' }
  const SCOPE = 'abcDEF_-123abcDEF_-123'

  it('hands the scope of the load to the row with every call of it: the spelling, the mount and each read', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }), HELD)
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined, SCOPE)
    await site.open('/a', undefined, undefined, undefined, '')
    expect(asked.map((ask) => [ask.call.fn, ask.scope])).toEqual([['canonical', SCOPE], ['mount', SCOPE], ['read', SCOPE]])
    expect(await answerer.canonical('fixproto', 'Hello', undefined, SCOPE)).toBe('hello')
    expect(asked[asked.length - 1]?.scope).toBe(SCOPE)
  })

  it('says the scheme opens only from the site for a load in no scope, and asks no one', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED), HELD)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toBeInstanceOf(OpensOnlyFrom)
    await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ scheme: 'fixproto', site: 'fixa.eth' })
    expect(asked).toHaveLength(0)
  })

  it('says the same when main refuses the scope it was given, since the scope ended or was never one', async () => {
    const { answerer } = harness(() => new ProtocolCallFailed('denied', 'no'), HELD)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined, SCOPE)).rejects.toBeInstanceOf(OpensOnlyFrom)
    await expect(answerer.canonical('fixproto', 'hello', undefined, SCOPE)).rejects.toBeInstanceOf(OpensOnlyFrom)
  })

  it('hands the scope it was given even for a scheme no site holds, and says no integration is on when main refuses it, as before', async () => {
    const { answerer, asked } = harness(() => new ProtocolCallFailed('denied', 'no'))
    await expect(answerer.canonical('fixproto', 'hello', undefined, SCOPE)).rejects.toBeInstanceOf(NoIntegrationNow)
    expect(asked[0]?.scope).toBe(SCOPE)
  })
})
