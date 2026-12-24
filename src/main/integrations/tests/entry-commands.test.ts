import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration, AccountIntegration } from '../../../contracts/index.js'
import { removeIntegration } from '../../../integrations/registry-edit.js'
import { createRegistryProviders } from '../../standards/registry-providers.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { DetailReply, EntryReply } from '../entry-commands.js'
import type { DetailFacts } from '../entry-detail.js'
import { integrationsDomain } from '../integrations-domain.js'
import { removeIntegration as removeInstalled } from '../remove-integration.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { ORIGIN, builtIn, grantFor, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const READ = 'ETH_NET_0_1_READONLY'
const WALLET: Integration = { type: 'crypto', id: 'wallet', name: 'Wallet', codes: ['XMR_0_1'], background: true, uses: [{ code: READ, why: 'reads balances' }] }
const WALLET_ID = `${ORIGIN}#wallet`
const node = (name: string) => builtIn(name, 'network-node', READ, { provides: [READ] })

const facts = (extra: Partial<DetailFacts> = {}): DetailFacts => ({
  titleOf: () => 'Ethereum network',
  healthOf: () => ({ status: 'working' }),
  connectionOf: async () => ({ level: 2, by: 'Orivon' }),
  siteGrants: () => [],
  restarts: new Map(),
  ...extra
})

function open (privateSession = false, userData = profile()): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  service.seedBuiltIns([node('a'), node('b')])
  return service
}

function withWallet (userData = profile()): IntegrationsService {
  const service = open(false, userData)
  expect(service.install(installed(WALLET, 'XMR_0_1')).ok).toBe(true)
  service.grants.put(grantFor(WALLET, ORIGIN, {
    uses: [{ code: READ, groups: ['read'] }],
    grants: [{ id: 'crypto', risk: 8, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: true }]
  }))
  return service
}

describe('the Allow of a program an integration may no longer run', () => {
  const declared = (args: readonly string[]): Integration => ({ type: 'network-node', id: 'runner', name: 'Runner', codes: ['LLM_0_1'], entry: 'node.html', capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: args } }] } } })
  const RUNNER = `${ORIGIN}#runner`
  const principal = integrationPrincipal(ORIGIN, 'runner')
  const allow = { type: 'setGrant', id: RUNNER, grant: 'capability:native.run', on: true }

  function setUp (answer: Partial<QuestionResult> = { response: 1, clicked: true }, over: { extra?: Partial<DetailFacts>, during?: (service: IntegrationsService) => void, privateSession?: boolean } = {}) {
    const service = open()
    service.install(installed(declared(['--serve']), 'LLM_0_1'))
    service.grants.put(grantFor(declared(['--serve']), ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }] }))
    const allowed: unknown[] = []
    const asked: QuestionSpec[] = []
    const detail = facts({ heldKind: () => false, allowKind: async (...given) => { allowed.push(given) }, ...over.extra })
    const domain = integrationsDomain({
      service: over.privateSession === true ? { ...service, privateSession: true } : service,
      modules: [],
      detail,
      ask: async (_caller, spec) => { asked.push(spec); over.during?.(service); return { response: spec.cancelId, checkboxChecked: false, ...answer } }
    })
    return { run: async (command: unknown): Promise<unknown> => await domain.handle(command, caller), asked, allowed }
  }

  it('asks over the row the install drew, with its second press, and gives back the programs named there', async () => {
    const { run, asked, allowed } = setUp()
    expect(await run(allow)).toEqual({ ok: true })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'consent', title: 'Let Runner run a program on this computer?', buttons: ['Cancel', 'Allow'], cancelId: 0, guarded: [1], doublePressWhenRisky: [1], choices: [{ risk: 'severe', fixed: true, message: 'Run Tool, a program on this computer', detail: expect.stringContaining('tool --serve') }] })
    expect(allowed).toEqual([[principal, 'native.run', ['tool']]])
  })

  it.each([
    ['the person pressed Cancel', { response: 0, clicked: true as const }],
    ['the person left the question', { response: 0 }],
    ['the answer was no press', { response: 1 }]
  ])('gives nothing when %s', async (_why, answer) => {
    const { run, allowed } = setUp(answer)
    expect(await run(allow)).toMatchObject({ ok: false, reason: 'declined' })
    expect(allowed).toEqual([])
  })

  it('gives nothing when an update moved what the question listed while it was open', async () => {
    const { run, allowed } = setUp(undefined, { during: (service) => {
      service.change((entries) => ({ ok: true, entries: entries.filter((entry) => entry.id !== RUNNER) }))
      service.install(installed(declared(['--listen']), 'LLM_0_1'))
    } })
    expect(await run(allow)).toMatchObject({ ok: false, reason: 'wrong-state' })
    expect(allowed).toEqual([])
  })

  it('asks nothing that could not be given: in a private window, for one Orivon turned off, for one that runs no program, and to take it away', async () => {
    for (const [{ run, asked, allowed }, command] of [
      [setUp(undefined, { privateSession: true }), allow],
      [setUp(undefined, { extra: { revocationOf: () => 'It was unsafe.' } }), allow],
      [setUp(), { ...allow, on: false }]
    ] as const) {
      expect(await run(command)).toMatchObject({ ok: false })
      expect([asked, allowed]).toEqual([[], []])
    }
    expect(await ask(withWallet())({ ...allow, id: WALLET_ID })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

const ask = (service: IntegrationsService, extra: Partial<DetailFacts> = {}) => {
  const domain = integrationsDomain({ service, modules: [], detail: facts(extra) })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}
const recordOf = (service: IntegrationsService) => service.grants.get(integrationPrincipal(ORIGIN, 'wallet') ?? '')

describe('the detail an integration\'s page asks for', () => {
  it('answers with the detail of the integration, and says so plainly when there is none', async () => {
    const run = ask(withWallet())
    const reply = await run({ type: 'entry', id: WALLET_ID }) as DetailReply
    expect(reply).toMatchObject({ ok: true, entry: { id: WALLET_ID, name: 'Wallet', connection: 'Integration L2 · Orivon', uses: [{ code: READ, answeredBy: 'A' }] } })
    expect(await run({ type: 'entry', id: 'builtin:nobody' })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await run({ type: 'entry', id: 7 })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('is not there in a build without what it reads', async () => {
    const domain = integrationsDomain({ service: withWallet(), modules: [] })
    expect(await domain.handle({ type: 'entry', id: WALLET_ID }, caller)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('says why Orivon turned the integration off when the list does, from the same source', async () => {
    const service = withWallet()
    const domain = integrationsDomain({ service, modules: [], detail: facts(), revocationOf: (row) => row.id === WALLET_ID ? 'It sent addresses away.' : undefined })
    expect(await domain.handle({ type: 'entry', id: WALLET_ID }, caller)).toMatchObject({ ok: true, entry: { turnedOffByOrivon: 'It sent addresses away.', removable: true } })
    expect(await domain.handle({ type: 'entry', id: 'builtin:a' }, caller)).toMatchObject({ ok: true, entry: { removable: false } })
  })

  it('still answers when the score providers or the connection ask fail', async () => {
    const run = ask(withWallet(), { connectionOf: async () => { throw new Error('no answer') }, scoreOf: async () => { throw new Error('no answer') } })
    expect(await run({ type: 'entry', id: WALLET_ID })).toMatchObject({ ok: true, entry: { connection: 'Integration not rated' } })
  })
})

describe('naming the row that answers a code for one integration', () => {
  it('keeps the row in the integration\'s record, and the browser\'s choice again when it is put back', async () => {
    const userData = profile()
    const service = withWallet(userData)
    const run = ask(service)
    expect(await run({ type: 'override', id: WALLET_ID, code: READ, chosen: 'builtin:b' })).toEqual({ ok: true })
    expect(recordOf(service)?.providerOverrides).toEqual({ [READ]: 'builtin:b' })
    const stored = JSON.parse(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')) as { grants: Array<{ providerOverrides: unknown }> }
    expect(stored.grants[0]?.providerOverrides).toEqual({ [READ]: 'builtin:b' })
    expect(await run({ type: 'entry', id: WALLET_ID })).toMatchObject({ entry: { uses: [{ answeredBy: 'B', chosen: 'builtin:b', browserDefault: 'A' }] } })

    expect(await run({ type: 'override', id: WALLET_ID, code: READ, chosen: null })).toEqual({ ok: true })
    expect(recordOf(service)?.providerOverrides).toEqual({})
  })

  it('changes who answers the integration\'s own calls and nobody else\'s', async () => {
    const service = withWallet()
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    standards.providers.govern(table)
    for (const name of ['a', 'b']) {
      standards.providers.add({ id: name, name, where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => name } satisfies CodeProvider)
      table.bind(`builtin:${name}`, name)
    }
    const principal = integrationPrincipal(ORIGIN, 'wallet') ?? ''
    const answering = (who?: string): string[] => table.providersFor('ETH_NET_0_1', who as never).map((entry) => entry.id)
    expect(answering(principal)).toEqual(['a', 'b'])

    await ask(service)({ type: 'override', id: WALLET_ID, code: READ, chosen: 'builtin:b' })
    expect(answering(principal)).toEqual(['b'])
    expect(answering('https://bisq.eth')).toEqual(['a', 'b'])

    await ask(service)({ type: 'override', id: WALLET_ID, code: READ, chosen: null })
    expect(answering(principal)).toEqual(['a', 'b'])
  })

  it('replaces an earlier choice for the same module, whatever profile it was written under', async () => {
    const service = withWallet()
    const record = recordOf(service)
    if (record === undefined) throw new Error('no record')
    service.grants.put({ ...record, providerOverrides: { ETH_NET_0_1: 'builtin:a' } })
    await ask(service)({ type: 'override', id: WALLET_ID, code: READ, chosen: 'builtin:b' })
    expect(recordOf(service)?.providerOverrides).toEqual({ [READ]: 'builtin:b' })
  })

  it.each([
    ['a code the integration does not use', { code: 'IPFS_0_1', chosen: 'builtin:a' }],
    ['a row that cannot answer it', { code: READ, chosen: 'builtin:wallet' }],
    ['no code', { chosen: 'builtin:a' }],
    ['a choice that is no text', { code: READ, chosen: 4 }]
  ])('refuses %s and changes nothing', async (_name, fields) => {
    const service = withWallet()
    expect(await ask(service)({ type: 'override', id: WALLET_ID, ...fields })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(recordOf(service)?.providerOverrides).toEqual({})
  })

  it('refuses a built-in, which has no record, and an integration that is not there', async () => {
    const service = withWallet()
    expect(await ask(service)({ type: 'override', id: 'builtin:a', code: READ, chosen: 'builtin:b' })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask(service)({ type: 'override', id: 'https://nobody.example#x', code: READ, chosen: null })).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('lasts for the private window that made it and is never written', async () => {
    const userData = profile()
    const normal = withWallet(userData)
    expect(normal.setPrivateWindows(WALLET_ID, true).ok).toBe(true)
    const before = readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')
    const service = createIntegrationsService({ userData, privateSession: true, log: () => {} })
    service.seedBuiltIns([node('a'), node('b')])
    expect(await ask(service)({ type: 'override', id: WALLET_ID, code: READ, chosen: 'builtin:b' })).toEqual({ ok: true })
    expect(recordOf(service)?.providerOverrides).toEqual({ [READ]: 'builtin:b' })
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toBe(before)
    expect(recordOf(createIntegrationsService({ userData, privateSession: false, log: () => {} }))?.providerOverrides).toEqual({})
  })
})

describe('the grants an integration may be without', () => {
  it('switches an optional grant in the record and refuses to switch one the integration cannot do without', async () => {
    const service = withWallet()
    const run = ask(service)
    expect(await run({ type: 'setGrant', id: WALLET_ID, grant: 'background', on: false })).toEqual({ ok: true })
    expect(recordOf(service)?.grants.map((item) => [item.id, item.on])).toEqual([['crypto', true], ['background', false]])
    expect(await run({ type: 'setGrant', id: WALLET_ID, grant: 'crypto', on: false })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await run({ type: 'setGrant', id: WALLET_ID, grant: 'nothing', on: false })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await run({ type: 'setGrant', id: WALLET_ID, grant: 'background', on: 'no' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(recordOf(service)?.grants.map((item) => item.on)).toEqual([true, false])
  })
})

describe('Allow in private windows', () => {
  it('is kept for the integration, in a normal window', async () => {
    const userData = profile()
    const service = withWallet(userData)
    expect(await ask(service)({ type: 'setPrivateWindows', id: WALLET_ID, allowed: true })).toEqual({ ok: true })
    expect(service.entries().find((row) => row.id === WALLET_ID)?.privateWindows).toBe(true)
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toContain('"privateWindows":true')
    expect(await ask(service)({ type: 'setPrivateWindows', id: 'builtin:a', allowed: false })).toEqual({ ok: true })
  })

  it('is refused in a private window, whatever the row', async () => {
    const service = open(true)
    expect(await ask(service)({ type: 'setPrivateWindows', id: 'builtin:a', allowed: false })).toEqual({ ok: false, reason: 'private-session' })
    expect(service.entries().find((row) => row.id === 'builtin:a')?.privateWindows).toBeUndefined()
  })

  it.each([
    ['no answer', { allowed: undefined }],
    ['a word', { allowed: 'yes' }]
  ])('refuses %s', async (_name, fields) => {
    expect(await ask(open())({ type: 'setPrivateWindows', id: 'builtin:a', ...fields })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('refuses a payment and an integration that is not there', async () => {
    const service = open()
    expect(service.install(installed({ type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] }, 'payment')).ok).toBe(true)
    expect(await ask(service)({ type: 'setPrivateWindows', id: `${ORIGIN}#swap`, allowed: true })).toEqual({ ok: false, reason: 'not-switchable' })
    expect(await ask(service)({ type: 'setPrivateWindows', id: 'builtin:nobody', allowed: true })).toEqual({ ok: false, reason: 'unknown-entry' })
  })
})

describe('restarting a built-in node', () => {
  it('starts the restart and answers at once, without waiting for the node', async () => {
    const restart = vi.fn(async () => await new Promise<void>(() => {}))
    const run = ask(open(), { restarts: new Map([['builtin:a', restart]]) })
    expect(await run({ type: 'restart', id: 'builtin:a' })).toEqual({ ok: true })
    expect(restart).toHaveBeenCalledOnce()
  })

  it('has nothing to restart for a row that is no node of the browser\'s', async () => {
    const run = ask(open())
    expect(await run({ type: 'restart', id: 'builtin:b' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('says in the log, and nowhere else, when a restart fails', async () => {
    const log = vi.fn()
    const service = open()
    const { entryCommands } = await import('../entry-commands.js')
    const commands = entryCommands(service, facts({ restarts: new Map([['builtin:a', async () => { throw new Error('port taken') }]]) }), log)
    expect(commands.restart('builtin:a')).toEqual({ ok: true })
    await new Promise((resolve) => setImmediate(resolve))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('port taken'))
  })
})

describe('a built-in survives every way a person has to remove an integration', () => {
  it('is refused by the page\'s command, the service, the edit and a change that would drop it', async () => {
    const service = withWallet()
    const before = service.entries().map((row) => row.id)
    const remove = (id: string) => removeInstalled({
      integrations: service,
      bundles: { release: vi.fn(async () => {}), holdsFiles: vi.fn(async () => false) },
      registry: { uninstall: vi.fn() },
      use: { forgetPrincipal: vi.fn(), forgetCodeEverywhere: vi.fn() },
      broker: { forgetOrigin: vi.fn(async () => {}) },
      endHost: async () => {},
      refuseStarts: () => {},
      allowStarts: () => {},
      forgetKept: async () => {},
      forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const
    }, id)
    const domain = integrationsDomain({ service, modules: [], remove })
    expect(await domain.handle({ type: 'remove', id: 'builtin:a' }, caller)).toEqual({ ok: false, reason: 'built-in' })
    expect(service.uninstall('builtin:a')).toEqual({ ok: false, reason: 'built-in' })
    expect(removeIntegration(service.entries(), 'builtin:a')).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((entries) => ({ ok: true, entries: entries.filter((row) => row.id !== 'builtin:a') }))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.entries().map((row) => row.id)).toEqual(before)
  })

  it('stays when a private window is the one asking', async () => {
    const service = open(true)
    expect(service.uninstall('builtin:a').ok).toBe(false)
    expect(service.entries().some((row) => row.id === 'builtin:a')).toBe(true)
  })
})

describe('the Allow of a camera an Account may no longer use', () => {
  const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
  const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [descriptor], capabilities: { media: { camera: true } } }
  const id = `${ORIGIN}#signer`

  function setUp (response: number) {
    const service = open()
    service.install(installed(signer, 'account'))
    service.grants.put(grantFor(signer, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] }))
    const allowed: unknown[] = []
    const asked: QuestionSpec[] = []
    const domain = integrationsDomain({
      service,
      modules: [],
      detail: facts({ heldKind: () => false, allowKind: async (...given) => { allowed.push(given) } }),
      ask: async (_caller, spec) => { asked.push(spec); return { response, clicked: true, checkboxChecked: false } }
    })
    return { run: async (): Promise<unknown> => await domain.handle({ type: 'setGrant', id, grant: 'capability:media.camera', on: true }, caller), asked, allowed }
  }

  it('asks over the row the install drew and gives the camera back', async () => {
    const { run, asked, allowed } = setUp(1)
    expect(await run()).toEqual({ ok: true })
    expect(asked[0]).toMatchObject({ title: 'Let Signer use the camera in its panel?', buttons: ['Cancel', 'Allow'], choices: [{ icon: 'media.camera', message: 'Use the camera in its panel', fixed: true }] })
    expect(allowed).toEqual([[integrationPrincipal(ORIGIN, 'signer'), 'media.camera', []]])
  })

  it('gives nothing when the person pressed Cancel', async () => {
    const { run, allowed } = setUp(0)
    expect(await run()).toMatchObject({ ok: false, reason: 'declined', detail: 'Signer still may not use the camera: you did not allow it.' })
    expect(allowed).toEqual([])
  })
})
