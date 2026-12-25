import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityKind, Pattern } from '../../../contracts/index.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { UncheckedSourceAnswer, UncheckedSourceFacts } from '../../consent/unchecked-source-prompt.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { LoadChoicesStore } from '../load-choices.js'
import { createProtocolCap } from '../protocol-trust.js'

// The pages an integration serves for a scheme it claims are held for a broad grant not yet confirmed while the integration is not judged Web3, and
// not at all once it is. The question itself is tested in ../../consent/tests/unchecked-source-prompt.test.ts.
const askAbout = vi.fn<(caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal) => Promise<UncheckedSourceAnswer>>()
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: askAbout }))

const { createUncheckedSource } = await import('../unchecked-source.js')

const PAGE = 'https://hello.fixproto.orivon'
const OTHER = 'https://pick.eth'
const HANDLE = 'p0123456789ab'
const CLAIM = { scheme: 'fixproto', followsNames: false, by: { row: HANDLE, name: 'Fixture protocol' } }
const IDENTITY = { kind: 'builtin', rowId: 'builtin:fixproto' } as const
interface Held { capability: CapabilityKind, patterns: readonly Pattern[] }
const connectAll: Held = { capability: 'tcp.connect', patterns: ['*:*'] }

type Settled = { level: number, by: string } | undefined

function setup (grants: Record<string, readonly Held[]> = { [PAGE]: [connectAll], [OTHER]: [connectAll] }) {
  ADDRESSES.claimSchemes([CLAIM])
  let settled: Settled
  let asking = false
  const integrationFor = vi.fn(async () => { settled = pending.answer ?? settled; asking = false; return {} as never })
  const pending: { answer: Settled } = { answer: undefined }
  const scores = { integrationFor, integrationKnown: () => settled as never, integrationPending: () => asking }
  const cap = createProtocolCap((handle) => handle === HANDLE ? { identity: IDENTITY } : undefined, scores)
  const reloads: string[] = []
  const broker = {
    app: {
      grants: async () => [],
      persistedAppsSync: () => Object.entries(grants).map(([origin, held]) => ({ origin, appName: undefined, pickedPaths: {}, grants: Object.fromEntries(held.map(({ capability, patterns }) => [capability, { patterns, grantedAt: 0 }])) }))
    },
    onGrantsChanged: () => () => {},
    revokePersisted: async () => true
  }
  const source = createUncheckedSource({
    broker, choices: new LoadChoicesStore(null), protocolCap: cap,
    tabsOn: (origin) => [{ reload: () => { reloads.push(origin) } }], callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller
  })
  return {
    source, reloads, integrationFor,
    /** What the providers will say once asked; before that nothing is known and the first provider is being asked. */
    willJudge: (answer: Settled) => { pending.answer = answer; asking = true },
    judged: (answer: Settled) => { settled = answer }
  }
}

beforeEach(() => { askAbout.mockReset() })
afterEach(() => { ADDRESSES.claimSchemes([]) })

describe('the held set for a page an integration serves for its scheme', () => {
  it('holds it as any page while the integration is unjudged, judged below Web3, or still being asked', () => {
    const { source, judged, willJudge } = setup()
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
    judged({ level: 3, by: 'Attila' })
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
    willJudge({ level: 4, by: 'Attila' })
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
  })

  it('holds nothing once the integration is judged Web3', () => {
    const { source, judged } = setup()
    judged({ level: 4, by: 'Attila' })
    expect(source.holds(PAGE)).toEqual([])
  })

  it('leaves every other site held by what it holds, whatever an integration is rated', () => {
    const { source, judged } = setup()
    judged({ level: 4, by: 'Attila' })
    expect(source.holds(OTHER)).toEqual(['https', 'http', 'node'])
  })

  it('holds nothing for a page that holds no broad grant, whatever the integration is rated', () => {
    const { source } = setup({ [PAGE]: [{ capability: 'fs', patterns: [] }] })
    expect(source.holds(PAGE)).toEqual([])
  })
})

describe('settling the rating before a page load is held', () => {
  it('asks the providers about the integration of a page that holds a broad grant, and then holds nothing when they say Web3', async () => {
    const { source, willJudge, integrationFor } = setup()
    willJudge({ level: 4, by: 'Attila' })
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
    await source.settle(PAGE)
    expect(integrationFor).toHaveBeenCalledWith(IDENTITY, 3_000)
    expect(source.holds(PAGE)).toEqual([])
  })

  it('holds the page after settling when they say less than Web3 or nothing', async () => {
    const { source, willJudge } = setup()
    willJudge({ level: 3, by: 'Attila' })
    await source.settle(PAGE)
    expect(source.holds(PAGE)).toEqual(['https', 'http', 'node'])
  })

  it('asks nobody for a page that holds no broad grant, or a site no integration serves', async () => {
    const { source, integrationFor } = setup({ [PAGE]: [{ capability: 'fs', patterns: [] }], [OTHER]: [connectAll] })
    await source.settle(PAGE)
    await source.settle(OTHER)
    expect(integrationFor).not.toHaveBeenCalled()
  })
})

describe('whether the integration that served a page lowers it', () => {
  const OTHER_ROW = 'p0123456789ac'

  it('is false once the providers say Web3 for the integration, and true while it is unjudged, judged below Web3 or still asked', async () => {
    const { source, judged, willJudge } = setup()
    judged({ level: 4, by: 'Attila' })
    expect(await source.lowers(PAGE, HANDLE)).toBe(false)
    judged({ level: 3, by: 'Attila' })
    expect(await source.lowers(PAGE, HANDLE)).toBe(true)
    judged(undefined)
    expect(await source.lowers(PAGE, HANDLE)).toBe(true)
    willJudge({ level: 3, by: 'Attila' })
    expect(await source.lowers(PAGE, HANDLE), 'still asked, then judged below Web3').toBe(true)
  })

  it('asks the providers about a rating still being settled before it answers, so a grant is not recorded under a verdict that is about to arrive', async () => {
    const { source, willJudge, integrationFor } = setup()
    willJudge({ level: 4, by: 'Attila' })
    expect(await source.lowers(PAGE, HANDLE)).toBe(false)
    expect(integrationFor).toHaveBeenCalledWith(IDENTITY, 3_000)
  })

  it('answers for a row the scheme no longer names as for an integration nobody rates, and nothing for a site no claimed scheme serves', async () => {
    const { source, judged } = setup()
    judged({ level: 4, by: 'Attila' })
    expect(await source.lowers(PAGE, OTHER_ROW)).toBe(true)
    expect(await source.lowers(OTHER, HANDLE)).toBeUndefined()
  })
})

describe('a page held before its integration was judged Web3', () => {
  it('is loaded again without a question once the providers say Web3', async () => {
    const { source, judged, reloads } = setup()
    judged({ level: 4, by: 'Attila' })
    await source.held({ host: 'hello.fixproto.orivon', row: HANDLE, server: 'Fixture protocol', navigation: true })
    expect(askAbout).not.toHaveBeenCalled()
    expect(reloads).toEqual([PAGE])
  })

  it('is asked about with the integration named where the server is, while it binds', async () => {
    askAbout.mockResolvedValue({ load: false, kept: [], dropped: [] })
    const { source } = setup()
    await source.held({ host: 'hello.fixproto.orivon', row: HANDLE, server: 'Fixture protocol', navigation: true })
    expect(askAbout).toHaveBeenCalledTimes(1)
    expect(askAbout.mock.calls[0]?.[1]).toMatchObject({ origin: PAGE, server: 'Fixture protocol', scheme: 'https' })
  })
})

describe('what the person confirmed on a claimed scheme\'s page', () => {
  it('holds for the integration that serves it, and is asked again when another serves the scheme', async () => {
    const { source } = setup()
    askAbout.mockImplementation(async (_caller, facts) => ({ load: true, kept: facts.grants.map(({ key }) => key), dropped: [] }))
    await source.held({ host: 'hello.fixproto.orivon', row: HANDLE, server: 'Fixture protocol', navigation: true })
    expect(source.holds(PAGE)).not.toContain('https')
    ADDRESSES.claimSchemes([{ ...CLAIM, by: { row: 'p0123456789ac', name: 'Another protocol' } }])
    expect(source.holds(PAGE)).toContain('https')
    ADDRESSES.claimSchemes([CLAIM])
    expect(source.holds(PAGE)).not.toContain('https')
  })
})
