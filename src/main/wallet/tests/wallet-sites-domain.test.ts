// The wallet page's requests about the addresses sites are given, over the whole wallet (real triage, registry rows, Account over the
// signer's own logic) with a fake broker (who holds which code) and a fake question. The threat cases are written first: two sites
// never meet at one address through a change of default or of a site's list, a list is taken only when the Account can derive it, a
// site switched off cannot connect again unasked, and looking at a table of addresses takes no index.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeDefault, setState } from '../../../integrations/registry-edit.js'
import type { AddressListInfo } from '../../../wallet/address-list.js'
import { choiceFor, MAIN_GROUP_ID } from '../../../wallet/address-groups.js'
import { connectDecision } from '../../../wallet/policy/connect-policy.js'
import { compatibleAccounts, listsFor } from '../../../wallet/triage.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { addressText } from '../address-views.js'
import { createConnections } from '../connections.js'
import { walletDomain } from '../wallet-domain.js'
import type { WalletHost } from '../wallet-domain.js'
import { createWalletConnect } from '../wallet-connect.js'
import type { WalletService } from '../wallet-service.js'
import { ETH_ADDRESS_0, walletFixture } from './wallet-fixture.js'
import { FIXTURE_ACCOUNT_ID } from './test-account.js'

const ETH = 'ETH_0_1'
const BTC = 'BTC_0_1'
const METAMASK = 'builtin:eth-metamask'
const LEDGER_LIVE = 'builtin:eth-ledger-live'
const LEGACY = 'builtin:eth-legacy'
const PRESSED: QuestionResult = { response: 1, checkboxChecked: false, clicked: true }
const CANCELLED: QuestionResult = { response: 0, checkboxChecked: false }
const PNG = 'data:image/png;base64,iVBORw0KGgo='
const caller = (): InternalCaller => ({ page: 'wallet', contents: {} as never })
const site = (name: string): string => `https://${name}.example`

type Reply = Record<string, any>

async function rig (options: { privateSession?: boolean, extraLists?: readonly AddressListInfo[], installedAccount?: { readonly label: string, readonly origin: string }, connectionsDir?: string } = {}) {
  const fixture = await walletFixture()
  const { triage, integrations } = fixture
  const connections = createConnections({ ...(options.connectionsDir === undefined ? {} : { dir: options.connectionsDir }), triage, log: () => {} })
  const holding = new Map<string, Set<string>>()
  const revoked: Array<[string, string]> = []
  const icons = new Map<string, string>()
  const asked: QuestionSpec[] = []
  const state = { answer: CANCELLED, revokeFails: false, groups: ['addresses'], defaultRefused: false }
  const installed = options.installedAccount
  const base: WalletService = installed === undefined
    ? fixture.service
    : {
        ...fixture.service,
        // The built-in's account read as an installed Account's: its label is the Account's own word, its origin the registry's.
        sources: async () => {
          const read = await fixture.service.sources()
          return { ...read, accounts: read.accounts.map((offer) => ({ ...offer, summary: { ...offer.summary, label: installed.label, providerOrigin: installed.origin } })) }
        }
      }
  const service: WalletService = options.extraLists === undefined
    ? base
    : {
        ...base,
        sources: async () => {
          const read = await base.sources()
          const extra = options.extraLists ?? []
          return { ...read, lists: [...read.lists, ...extra], entries: [...read.entries, ...extra.map((list) => ({ builtIn: true as const, id: list.id, type: 'address-list' as const, key: list.code, name: list.label, state: 'on' as const, installedAt: 0, order: 99 }))] as typeof read.entries }
        },
        // The same rule the real service applies, over the lists the test added.
        usableLists: async (code) => {
          const read = await service.sources()
          const defaultRow = read.entries.find((entry) => entry.type === 'address-list' && entry.key === code && entry.isDefault === true)
          return listsFor(read, code, compatibleAccounts(read, code)[0]).map((list) => ({ id: list.id, label: list.label, isDefault: list.id === defaultRow?.id }))
        }
      }
  const host: WalletHost = {
    privateSession: options.privateSession === true,
    vault: () => undefined,
    ask: async (_caller, spec) => { asked.push(spec); return await Promise.resolve(state.answer) },
    sites: {
      service: () => service,
      triage,
      connections,
      signingLog: fixture.log,
      holders: (code) => [...holding.get(code) ?? []],
      groupsOf: () => state.groups,
      revoke: (origin, code) => {
        if (state.revokeFails) throw new Error('the ledger would not')
        revoked.push([origin, code])
        holding.get(code)?.delete(origin)
      },
      setDefault: (code, listId) => state.defaultRefused ? 'list-unreadable' : integrations.change((entries) => makeDefault(entries, { id: listId, key: code })).ok,
      defaultRefused: (code, listId) => state.defaultRefused || integrations.wouldRefuse((entries) => makeDefault(entries, { id: listId, key: code })) === 'list-unreadable',
      favicon: (origin) => icons.get(origin) ?? null,
      display: (origin) => origin.replace('https://', '')
    }
  }
  const domain = walletDomain(host)
  const tab = caller()
  const send = async (command: unknown): Promise<Reply> => await domain.handle(command, tab) as Reply
  const connect = createWalletConnect({ service, triage, connections })
  /** The site is connected as the question connects it: the answer is kept, the grant is held. */
  const join = async (origin: string, codes: readonly string[] = [ETH], separate = false, how: 'asked' | 'level-4' = 'asked'): Promise<void> => {
    const offer = await connect.offer(origin, origin.replace('https://', ''), codes.map((code) => ({ code, group: 'addresses' })), { unlock: false, autoConnectOn: true })
    await offer?.settle(how, { codes, separate })
    for (const code of codes) holding.set(code, (holding.get(code) ?? new Set()).add(origin))
  }
  const addressOf = async (origin: string, code = ETH): Promise<string | null> => {
    const found = await service.siteAddress(origin, code)
    return found.ok ? await addressText({ service, triage }, found.address) : null
  }
  return { ...fixture, service, connections, holding, revoked, icons, asked, state, send, join, addressOf, connect }
}

describe('addresses given to sites stay apart through a change of default and of a site\'s list', () => {
  it('keeps one address per origin with two separate groups under one list and one under another, main group included', async () => {
    const r = await rig()
    // Two separate groups under the default list, one under another list (its own list chosen first).
    await r.join(site('a'), [ETH], true)
    await r.join(site('b'), [ETH], true)
    await r.join(site('c'), [ETH], false)
    expect((await r.send({ type: 'connections.setList', origin: site('c'), code: ETH, listId: LEGACY })).ok).toBe(true)
    expect((await r.send({ type: 'connections.setSeparate', origin: site('c'), separate: true })).ok).toBe(true)
    await r.join(site('d'), [ETH], false)

    // The default moves from MetaMask to Ledger Live, and one separate site picks Legacy by itself.
    r.state.answer = PRESSED
    expect((await r.send({ type: 'lists.setDefault', code: ETH, listId: LEDGER_LIVE })).ok).toBe(true)
    expect((await r.send({ type: 'connections.setList', origin: site('a'), code: ETH, listId: LEGACY })).ok).toBe(true)

    const origins = [site('a'), site('b'), site('c'), site('d')]
    const given = await Promise.all(origins.map(async (origin) => await r.addressOf(origin)))
    expect(given.every((address) => address !== null)).toBe(true)
    expect(new Set(given).size).toBe(origins.length)
    // Their indexes are held by one group each, and the main group's is another.
    const state = r.triage.state()
    const indexes = state.groups.flatMap((group) => group.indexes[ETH] === undefined ? [] : [group.indexes[ETH]])
    expect(new Set(indexes).size).toBe(indexes.length)
    expect(choiceFor(state, site('d'), ETH)?.groupId ?? MAIN_GROUP_ID).toBe(MAIN_GROUP_ID)
  })
})

describe('a site is moved to a list only when the Account that answers can derive it', () => {
  const FIXED: AddressListInfo = { id: 'fixture:eth-watch', code: ETH as AddressListInfo['code'], label: 'Watch list', kind: 'fixed' }

  async function refused (r: Awaited<ReturnType<typeof rig>>, command: Record<string, unknown>, reason: string): Promise<void> {
    const before = JSON.stringify(r.triage.state())
    const reply = await r.send(command)
    expect(reply).toEqual({ ok: false, reason })
    expect(JSON.stringify(r.triage.state())).toBe(before)
  }

  it.each([
    ['a fixed list', { listId: 'fixture:eth-watch' }, 'unknown-list'],
    ['a list of another code', { listId: 'builtin:btc-bip84' }, 'unknown-list'],
    ['a list that is switched off', { listId: LEGACY }, 'unknown-list'],
    ['a list nobody offers', { listId: 'builtin:nothing' }, 'unknown-list'],
    ['an id that is not a string', { listId: 7 }, 'invalid-request'],
    ['no id', {}, 'invalid-request']
  ])('refuses %s, whatever the page sends, and changes nothing', async (_name, extra, reason) => {
    const r = await rig({ extraLists: [FIXED] })
    await r.join(site('a'))
    expect(r.integrations.change((entries) => setState(entries, { id: LEGACY, key: ETH }, 'off')).ok).toBe(true)
    await refused(r, { type: 'connections.setList', origin: site('a'), code: ETH, ...extra }, reason)
  })

  it.each([
    ['a site that is not connected', { origin: site('stranger') }, 'not-connected'],
    ['an integration', { origin: 'integration:https://attila.example#scores' }, 'invalid-request'],
    ['an internal caller', { origin: 'internal:wallet' }, 'invalid-request'],
    ['an origin that is not one', { origin: 'not an origin' }, 'invalid-request'],
    ['a code that is not a wallet code', { origin: site('a'), code: 'IPFS_0_1' }, 'invalid-request']
  ])('refuses %s', async (_name, extra, reason) => {
    const r = await rig()
    await r.join(site('a'))
    await refused(r, { type: 'connections.setList', code: ETH, listId: LEDGER_LIVE, ...extra }, reason)
  })

  it('moves only the site it names, to a list it was offered', async () => {
    const r = await rig()
    await r.join(site('a'))
    await r.join(site('b'))
    const before = await r.addressOf(site('b'))
    expect(await r.send({ type: 'connections.setList', origin: site('a'), code: ETH, listId: LEGACY })).toEqual({ ok: true })
    expect(choiceFor(r.triage.state(), site('a'), ETH)?.listId).toBe(LEGACY)
    expect(await r.addressOf(site('b'))).toBe(before)
    expect(await r.addressOf(site('a'))).not.toBe(before)
  })
})

describe('switching a site off', () => {
  it('ends its grant of every wallet code it holds and leaves the mark, and keeps the choices', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH, BTC], true)
    const groupBefore = choiceFor(r.triage.state(), site('a'), ETH)?.groupId
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect(r.revoked).toEqual([[site('a'), ETH], [site('a'), BTC]])
    expect(r.connections.isSwitchedOff(site('a'), ETH, 'addresses')).toBe(true)
    expect(r.connections.isSwitchedOff(site('a'), BTC, 'addresses')).toBe(true)
    // Only Delete and Clear data forget: the address the site had is still its own.
    expect(choiceFor(r.triage.state(), site('a'), ETH)?.groupId).toBe(groupBefore)
    expect((await r.send({ type: 'connections.list' })).rows).toEqual([])
  })

  it('makes the next question about a Level 4 site draw, where a site never switched off still connects without one', async () => {
    const r = await rig()
    const rows = [{ code: ETH, group: 'addresses' }]
    const facts = { unlock: true, autoConnectOn: true }
    await r.join(site('a'), [ETH], false, 'level-4')
    await r.join(site('b'), [ETH], false, 'level-4')
    expect((await r.connect.offer(site('a'), 'a', rows, facts))?.silent).toBe(true)
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect((await r.connect.offer(site('a'), 'a', rows, facts))?.silent).toBe(false)
    // The mark is the wallet's own answer to the rule: the policy reads it, not the page.
    expect(connectDecision({ ...facts, existing: { switchedOff: r.connections.isSwitchedOff(site('a'), ETH, 'addresses') } })).toBe('prompt')
    expect((await r.connect.offer(site('b'), 'b', rows, facts))?.silent).toBe(true)
  })

  it('marks every group of a code the site holds, so none of them lets a Level 4 site back in unasked', async () => {
    const r = await rig()
    r.state.groups = ['addresses', 'sign']
    await r.join(site('a'), [ETH], false, 'level-4')
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect(r.connections.get(site('a'), ETH)?.switchedOff).toEqual(['addresses', 'sign'])
    const facts = { unlock: true, autoConnectOn: true }
    for (const group of ['addresses', 'sign']) expect((await r.connect.offer(site('a'), 'a', [{ code: ETH, group }], facts))?.silent).toBe(false)
  })

  it('marks every group of every wallet code, held or not, so a Level 4 site cannot come back by asking for another', async () => {
    const r = await rig()
    r.state.groups = ['addresses', 'sign']
    const facts = { unlock: true, autoConnectOn: true }
    await r.join(site('a'), [ETH], false, 'level-4')
    await r.join(site('b'), [ETH], false, 'level-4')
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect((await r.connect.offer(site('a'), 'a', [{ code: ETH, group: 'sign' }], facts))?.silent).toBe(false)
    expect((await r.connect.offer(site('a'), 'a', [{ code: BTC, group: 'addresses' }], facts))?.silent).toBe(false)
    expect((await r.connect.offer(site('b'), 'b', [{ code: BTC, group: 'sign' }], facts))?.silent).toBe(true)
  })

  it('leaves the mark even when a grant would not end, and says so', async () => {
    const r = await rig()
    await r.join(site('a'))
    r.state.revokeFails = true
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: false, reason: 'not-ended' })
    expect(r.connections.isSwitchedOff(site('a'), ETH, 'addresses')).toBe(true)
  })

  it.each([
    ['a site that holds nothing', { origin: site('stranger') }, 'not-connected'],
    ['an integration', { origin: 'integration:https://attila.example#scores' }, 'not-connected'],
    ['no origin', {}, 'not-connected']
  ])('refuses %s and ends nothing', async (_name, extra, reason) => {
    const r = await rig()
    await r.join(site('a'))
    expect(await r.send({ type: 'connections.turnOff', ...extra })).toEqual({ ok: false, reason })
    expect(r.revoked).toEqual([])
    expect(r.connections.list()).toHaveLength(1)
  })
})

describe('what the connections file keeps that this build cannot use', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
  const kept = (a: string): Record<string, unknown> => ({ principal: a, code: ETH, connectedAt: 1, how: 'trusted', switchedOff: [] })
  function folder (text: string | undefined): string {
    const dir = mkdtempSync(join(tmpdir(), 'sites-domain-'))
    dirs.push(dir)
    if (text !== undefined) writeFileSync(join(dir, 'connections.json'), text)
    return dir
  }
  const filed = (...records: unknown[]): string => folder(JSON.stringify({ version: 1, records }))
  const copies = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith('connections.set-aside-'))

  it('lists nothing of it when the file holds none, and what it keeps with the connections when it does', async () => {
    expect((await (await rig({ connectionsDir: filed() })).send({ type: 'connections.list' })).unread).toBeUndefined()
    const r = await rig({ connectionsDir: filed(kept(site('a')), 7) })
    const reply = await r.send({ type: 'connections.list' })
    expect(reply.unread).toMatchObject({ kind: 'records', count: 2, everySite: true })
    expect(reply.unread.items.map((item: Reply) => item.names)).toEqual([site('a'), expect.stringMatching(/no site/)])
  })

  it('writes the switch-off of a site the file has an item for beside the item, ends its grant, and keeps the item', async () => {
    const dir = filed(kept(site('a')))
    const r = await rig({ connectionsDir: dir })
    await r.join(site('a'))
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect(r.revoked).toEqual([[site('a'), ETH]])
    const written = (JSON.parse(readFileSync(join(dir, 'connections.json'), 'utf8')) as { records: Array<Record<string, unknown>> }).records
    expect(written).toContainEqual(kept(site('a')))
    expect(written.filter((each) => each['principal'] === site('a') && each['code'] === ETH && each['how'] === 'asked')).toMatchObject([{ switchedOff: ['addresses'] }])
  })

  it('ends the grant and holds the mark for this run alone when the file is not read at all', async () => {
    const dir = folder('{"version":2}')
    const r = await rig({ connectionsDir: dir })
    await r.join(site('a'))
    expect(await r.send({ type: 'connections.turnOff', origin: site('a') })).toEqual({ ok: true })
    expect(r.revoked).toEqual([[site('a'), ETH]])
    expect(r.connections.isSwitchedOff(site('a'), ETH, 'addresses')).toBe(true)
    expect(readFileSync(join(dir, 'connections.json'), 'utf8')).toBe('{"version":2}')
    expect((await r.send({ type: 'connections.list' })).unread).toMatchObject({ kind: 'file', copied: true })
  })

  it('asks first, changes nothing on Cancel, and on the press copies the file, takes the items out and answers with the copy', async () => {
    const dir = filed(kept(site('a')), 7)
    const before = readFileSync(join(dir, 'connections.json'), 'utf8')
    const r = await rig({ connectionsDir: dir })

    r.state.answer = CANCELLED
    expect(await r.send({ type: 'connections.setAside' })).toEqual({ ok: false, reason: 'cancelled' })
    expect(readFileSync(join(dir, 'connections.json'), 'utf8')).toBe(before)
    expect(copies(dir)).toEqual([])

    r.state.answer = PRESSED
    const reply = await r.send({ type: 'connections.setAside' })

    expect(reply).toMatchObject({ ok: true, items: 2 })
    expect(copies(dir)).toEqual([reply.copy])
    expect(readFileSync(join(dir, reply.copy as string), 'utf8')).toBe(before)
    expect(r.asked.at(-1)).toMatchObject({ kind: 'confirm', buttons: ['Cancel', 'Set aside (press twice)'], cancelId: 0, guarded: [1], doublePress: [1] })
    expect(r.asked.at(-1)?.message).toMatch(/copies the file first/)
    const after = await r.send({ type: 'connections.list' })
    expect(after.unread).toBeUndefined()
    expect(after.copies).toEqual([reply.copy])
    expect(r.connections.marksUnknown(site('a'))).toBe(false)
  })

  it('says what stays unknown to the person before it asks, and what a Level 4 site may then do', async () => {
    const r = await rig({ connectionsDir: filed(kept(site('a'))) })
    r.state.answer = CANCELLED
    await r.send({ type: 'connections.setAside' })
    const said = `${r.asked[0]?.title ?? ''} ${r.asked[0]?.message ?? ''} ${r.asked[0]?.detail ?? ''}`
    expect(said).toMatch(/1 item/)
    expect(said).toMatch(/Level 4/)
    expect(said).toMatch(/without a question/)
  })

  it('refuses with nothing to set aside, without asking, and with the copy that could not be made', async () => {
    const none = await rig({ connectionsDir: filed() })
    expect(await none.send({ type: 'connections.setAside' })).toEqual({ ok: false, reason: 'nothing-kept' })
    expect(none.asked).toEqual([])

    const dir = folder(undefined)
    mkdirSync(join(dir, 'connections.json'))
    const stuck = await rig({ connectionsDir: dir })
    stuck.state.answer = PRESSED
    expect(await stuck.send({ type: 'connections.setAside' })).toEqual({ ok: false, reason: 'copy-failed' })
  })

  it('is refused in a private runtime, like every change of the page', async () => {
    const r = await rig({ privateSession: true })
    expect(await r.send({ type: 'connections.setAside' })).toEqual({ ok: false, reason: 'private' })
  })
})

describe('the table of addresses', () => {
  it('derives five rows a press and takes no index, makes no group and moves no counter', async () => {
    const r = await rig()
    const before = JSON.stringify(r.triage.state())
    const jobs = r.signerJobs.length
    const reply = await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: 0 })
    expect(reply.ok).toBe(true)
    expect(reply.rows.map((row: Reply) => row.path)).toEqual([0, 1, 2, 3, 4].map((i) => `m/44'/60'/0'/0/${String(i)}`))
    expect(reply.rows[0].address).toBe(ETH_ADDRESS_0)
    expect(reply.next).toBe(5)
    expect(r.signerJobs.length - jobs).toBeLessThanOrEqual(5)
    expect(JSON.stringify(r.triage.state())).toBe(before)
  })

  it('labels an index with the group that holds it, whoever uses it, and leaves the others without one', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH], true)
    const eth = (await r.send({ type: 'addresses.list' })).cryptos.find((panel: Reply) => panel.code === ETH)
    expect(eth.labels).toEqual({ 0: 'Main', 20: 'Separate for a.example' })
    expect(await r.send({ type: 'groups.rename', id: 'site-1', label: 'Bisq' })).toEqual({ ok: true })
    expect((await r.send({ type: 'addresses.list' })).cryptos.find((panel: Reply) => panel.code === ETH).labels[20]).toBe('Bisq')
  })

  it('stops at the total and refuses a place past it', async () => {
    const r = await rig()
    const last = await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: 45 })
    expect(last.rows).toHaveLength(5)
    expect(last.next).toBeNull()
    expect(await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: 50 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: -1 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: 1.5 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await r.send({ type: 'addresses.more', code: ETH, listId: METAMASK, from: '0' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it.each([
    ['a list of another code', { code: ETH, listId: 'builtin:btc-bip84' }],
    ['a list nobody offers', { code: ETH, listId: 'builtin:nothing' }]
  ])('refuses %s', async (_name, extra) => {
    const r = await rig()
    expect(await r.send({ type: 'addresses.more', from: 0, ...extra })).toEqual({ ok: false, reason: 'unknown-list' })
  })

  it('refuses a code that is not a wallet code', async () => {
    const r = await rig()
    expect(await r.send({ type: 'addresses.more', code: 'IPFS_0_1', listId: METAMASK, from: 0 })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('lists the Cryptos an Account answers with their lists, the default first, and the groups', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH], true)
    const reply = await r.send({ type: 'addresses.list' })
    const eth = reply.cryptos.find((panel: Reply) => panel.code === ETH)
    expect(eth.title).toBe('Ethereum')
    expect(eth.lists.map((list: Reply) => [list.id, list.isDefault])).toEqual([[METAMASK, true], [LEDGER_LIVE, false], [LEGACY, false]])
    expect(reply.groups).toEqual([
      { id: 'main', label: 'Main', main: true, count: 0, sites: [] },
      { id: 'site-1', label: 'Separate for a.example', main: false, count: 1, sites: ['a.example'] }
    ])
  })
})

describe('the default list', () => {
  it('asks first, changes nothing on Cancel, and on Use moves the sites that follow the default and no other', async () => {
    const r = await rig()
    await r.join(site('a'))
    await r.join(site('b'))
    expect((await r.send({ type: 'connections.setList', origin: site('b'), code: ETH, listId: LEDGER_LIVE })).ok).toBe(true)
    const [aBefore, bBefore] = [await r.addressOf(site('a')), await r.addressOf(site('b'))]

    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: LEGACY })).toEqual({ ok: false, reason: 'cancelled' })
    expect(await r.addressOf(site('a'))).toBe(aBefore)
    expect(r.asked).toHaveLength(1)
    expect(r.asked[0]).toMatchObject({ title: 'Use Legacy path for new addresses?', buttons: ['Cancel', 'Use this path'], detail: '1 connected site follows the default and will see a new address.' })

    r.state.answer = PRESSED
    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: LEGACY })).toEqual({ ok: true })
    expect(await r.addressOf(site('a'))).not.toBe(aBefore)
    expect(await r.addressOf(site('b'))).toBe(bBefore)
    const listing = await r.send({ type: 'addresses.list' })
    expect(listing.cryptos.find((panel: Reply) => panel.code === ETH).lists.map((list: Reply) => list.id)[0]).toBe(LEGACY)
  })

  it('refuses before the question, with the reason, when a file of the registry cannot be used, and changes nothing', async () => {
    const r = await rig()
    await r.join(site('a'))
    const before = await r.addressOf(site('a'))
    r.state.answer = PRESSED
    r.state.defaultRefused = true
    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: LEGACY })).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(r.asked).toEqual([])
    r.state.defaultRefused = false
    expect(await r.addressOf(site('a'))).toBe(before)
  })

  it('does not ask when the list is already the default', async () => {
    const r = await rig()
    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: METAMASK })).toEqual({ ok: true })
    expect(r.asked).toEqual([])
  })

  it('refuses a list that is switched off and a fixed list, without asking', async () => {
    const r = await rig({ extraLists: [{ id: 'fixture:eth-watch', code: ETH as AddressListInfo['code'], label: 'Watch list', kind: 'fixed' }] })
    expect(r.integrations.change((entries) => setState(entries, { id: LEGACY, key: ETH }, 'off')).ok).toBe(true)
    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: LEGACY })).toEqual({ ok: false, reason: 'unknown-list' })
    expect(await r.send({ type: 'lists.setDefault', code: ETH, listId: 'fixture:eth-watch' })).toEqual({ ok: false, reason: 'unknown-list' })
    expect(r.asked).toEqual([])
  })

  it.each([
    ['a list of another code', { code: ETH, listId: 'builtin:btc-bip84' }, 'unknown-list'],
    ['a code that is not a wallet code', { code: 'IPFS_0_1', listId: METAMASK }, 'invalid-request']
  ])('refuses %s without asking', async (_name, extra, reason) => {
    const r = await rig()
    expect(await r.send({ type: 'lists.setDefault', ...extra })).toEqual({ ok: false, reason })
    expect(r.asked).toEqual([])
  })
})

describe('separate address and groups', () => {
  it('gives a connected site an address of its own, and back to the main one, with every code it holds', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH, BTC])
    const mainEth = await r.addressOf(site('a'))
    expect(await r.send({ type: 'connections.setSeparate', origin: site('a'), separate: true })).toEqual({ ok: true })
    expect(await r.addressOf(site('a'))).not.toBe(mainEth)
    expect(await r.addressOf(site('a'), BTC)).not.toBeNull()
    const listed = (await r.send({ type: 'connections.list' })).rows[0]
    expect(listed.separate).toBe(true)
    expect(await r.send({ type: 'connections.setSeparate', origin: site('a'), separate: false })).toEqual({ ok: true })
    expect(await r.addressOf(site('a'))).toBe(mainEth)
    expect((await r.send({ type: 'connections.list' })).rows[0].separate).toBe(false)
  })

  it('refuses a site that is not connected and a switch that is not a boolean', async () => {
    const r = await rig()
    await r.join(site('a'))
    expect(await r.send({ type: 'connections.setSeparate', origin: site('stranger'), separate: true })).toEqual({ ok: false, reason: 'not-connected' })
    expect(await r.send({ type: 'connections.setSeparate', origin: site('a'), separate: 'yes' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('renames a group, and refuses a name that cannot be shown and a group that is not there', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH], true)
    expect(await r.send({ type: 'groups.rename', id: 'site-1', label: 'Bisq' })).toEqual({ ok: true })
    expect(r.triage.state().groups.find((group) => group.id === 'site-1')?.label).toBe('Bisq')
    for (const label of ['x'.repeat(61), ' padded ', 'bidi‮text', '']) {
      expect(await r.send({ type: 'groups.rename', id: 'site-1', label })).toMatchObject({ ok: false })
    }
    expect(await r.send({ type: 'groups.rename', id: 'site-1', label: 'x'.repeat(61) })).toEqual({ ok: false, reason: 'invalid-label' })
    expect(await r.send({ type: 'groups.rename', id: 'site-99', label: 'Fine' })).toEqual({ ok: false, reason: 'unknown-group' })
    expect(await r.send({ type: 'groups.rename', id: 7, label: 'Fine' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.triage.state().groups.find((group) => group.id === 'site-1')?.label).toBe('Bisq')
  })
})

describe('the connected sites', () => {
  it('lists each site that holds a wallet code, with the address it has and the lists it may choose, and nothing the page could fill in', async () => {
    const r = await rig()
    r.icons.set(site('a'), PNG)
    r.icons.set(site('b'), 'https://evil.example/icon.png')
    await r.join(site('a'), [ETH, BTC])
    await r.join(site('b'), [ETH], true, 'level-4')
    const { rows } = await r.send({ type: 'connections.list' })
    expect(rows.map((row: Reply) => row.display).sort()).toEqual(['a.example', 'b.example'])
    const a = rows.find((row: Reply) => row.origin === site('a'))
    const b = rows.find((row: Reply) => row.origin === site('b'))
    expect(a.favicon).toBe(PNG)
    expect(b.favicon).toBeNull()
    expect(a.codes.map((code: Reply) => code.title)).toEqual(['Ethereum', 'Bitcoin'])
    expect(a.codes[0].full).toBe(ETH_ADDRESS_0)
    expect(a.codes[0].address).toBe('0x9858Ef…aEda94')
    expect(a.codes[0].lists.map((list: Reply) => list.id)).toEqual([METAMASK, LEDGER_LIVE, LEGACY])
    expect(a.codes[0].listId).toBe(METAMASK)
    expect(a).toMatchObject({ separate: false, how: 'asked' })
    expect(b).toMatchObject({ separate: true, how: 'level-4' })
  })

  it('shows only sites, and never allocates an index for one that has none yet', async () => {
    const r = await rig()
    r.holding.set(ETH, new Set([site('quiet'), 'integration:https://attila.example#scores', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop']))
    const before = JSON.stringify(r.triage.state())
    const { rows } = await r.send({ type: 'connections.list' })
    expect(rows.map((row: Reply) => row.origin)).toEqual([site('quiet')])
    expect(rows[0].codes[0].address).toBeNull()
    expect(JSON.stringify(r.triage.state())).toBe(before)
  })

  it('names the sites by a fixed number and says when more were left out', async () => {
    const r = await rig()
    r.holding.set(ETH, new Set(Array.from({ length: 103 }, (_, at) => site(`s${String(at)}`))))
    const reply = await r.send({ type: 'connections.list' })
    expect(reply.rows).toHaveLength(100)
    expect(reply.more).toBe(true)
  })
})

describe('the signing log', () => {
  const sign = (r: Awaited<ReturnType<typeof rig>>, at: number, principal: string, outcome: 'signed' | 'rejected' | 'failed' = 'signed', kind: 'sign' | 'cipher' = 'sign'): void => {
    r.log.append({ at, principal, accountEntryId: FIXTURE_ACCOUNT_ID, accountId: r.accountId, kind, operation: kind === 'sign' ? 'eth-personal-message' : 'encrypt', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome, ...(kind === 'sign' ? { headline: `Sign a message ${String(at)}` } : {}) })
  }

  it('lists the lines newest first with the words a person reads, and continues from the oldest it gave', async () => {
    const r = await rig()
    for (let at = 1; at <= 30; at += 1) sign(r, at, at % 2 === 0 ? site('even') : site('odd'), at === 30 ? 'rejected' : 'signed')
    const first = await r.send({ type: 'log.read' })
    expect(first.rows).toHaveLength(25)
    expect(first.rows[0]).toMatchObject({ at: 30, site: 'even.example', account: 'Main account', what: 'Sign a message 30', result: 'Rejected' })
    expect(first.rows[1].result).toBe('Signed')
    expect(first.older).toBe(first.rows[24].seq)
    const next = await r.send({ type: 'log.read', before: first.older })
    expect(next.rows.map((row: Reply) => row.at)).toEqual([5, 4, 3, 2, 1])
    expect(next.older).toBeNull()
    expect(first.sites).toEqual([{ principal: site('even'), label: 'even.example' }, { principal: site('odd'), label: 'odd.example' }])
  })

  it('gives the words of a Crypto as its own, its name before them, and the browser\'s with no name', async () => {
    const r = await rig()
    const line = { principal: site('a'), accountEntryId: FIXTURE_ACCOUNT_ID, accountId: r.accountId, kind: 'sign', operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed' } as const
    r.log.append({ ...line, at: 1, headline: 'The browser cannot read this request' })
    r.log.append({ ...line, at: 2, headline: 'Sign in to shop.example', readBy: 'Their Crypto' })
    const { rows } = await r.send({ type: 'log.read' })
    expect(rows.map((row: Reply) => row.what)).toEqual(['Their Crypto: Sign in to shop.example', 'The browser cannot read this request'])
  })

  it('filters to one site and words a cipher call, a failure and a caller that is not a site', async () => {
    const r = await rig()
    sign(r, 1, site('a'))
    sign(r, 2, 'integration:https://attila.example#scores', 'failed', 'cipher')
    const only = await r.send({ type: 'log.read', site: site('a') })
    expect(only.rows.map((row: Reply) => row.at)).toEqual([1])
    const all = await r.send({ type: 'log.read' })
    expect(all.rows[0]).toMatchObject({ site: 'scores (integration of attila.example)', what: 'Encrypted a message', result: 'Failed' })
  })

  it.each([[{ before: -1 }], [{ before: 1.5 }], [{ before: '3' }], [{ site: 7 }], [{ site: '' }]])('refuses %j', async (extra) => {
    const r = await rig()
    expect(await r.send({ type: 'log.read', ...extra })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('says an account that is gone is not available, and has no line for a log that is empty', async () => {
    const r = await rig()
    expect(await r.send({ type: 'log.read' })).toEqual({ ok: true, rows: [], older: null, sites: [] })
    r.log.append({ at: 1, principal: site('a'), accountEntryId: FIXTURE_ACCOUNT_ID, accountId: 'gone', kind: 'sign', operation: 'eth-personal-message', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed' })
    const { rows } = await r.send({ type: 'log.read' })
    expect(rows[0]).toMatchObject({ account: 'An account that is not available', what: 'Signed eth-personal-message' })
  })
})

describe('a private runtime', () => {
  it.each([
    ['addresses.list', {}], ['addresses.more', { code: ETH, listId: METAMASK, from: 0 }], ['lists.setDefault', { code: ETH, listId: LEDGER_LIVE }],
    ['groups.rename', { id: 'main', label: 'x' }], ['connections.list', {}], ['connections.turnOff', { origin: site('a') }],
    ['connections.setSeparate', { origin: site('a'), separate: true }], ['connections.setList', { origin: site('a'), code: ETH, listId: LEDGER_LIVE }], ['log.read', {}]
  ])('refuses %s before it reads, asks or changes anything', async (type, body) => {
    const r = await rig({ privateSession: true })
    await r.join(site('a'))
    const before = JSON.stringify(r.triage.state())
    const jobs = r.signerJobs.length
    expect(await r.send({ type, ...body })).toEqual({ ok: false, reason: 'private' })
    expect(r.asked).toEqual([])
    expect(r.revoked).toEqual([])
    expect(r.signerJobs.length).toBe(jobs)
    expect(JSON.stringify(r.triage.state())).toBe(before)
  })
})

describe('before the wallet is ready', () => {
  it('answers unavailable instead of throwing when the wallet service is not up', async () => {
    const r = await rig()
    const domain = walletDomain({
      privateSession: false, vault: () => undefined, ask: async () => await Promise.resolve(CANCELLED), 
      sites: { service: () => undefined, triage: r.triage, connections: r.connections, signingLog: r.log, holders: () => [], groupsOf: () => [], revoke: () => {}, setDefault: () => false, defaultRefused: () => false, favicon: () => null, display: (origin) => origin }
    })
    for (const type of ['addresses.list', 'connections.list', 'log.read']) expect(await domain.handle({ type }, caller())).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('an installed Account\'s account is named with the site it comes from wherever the wallet page draws it', () => {
  const hostile = { label: 'Savings', origin: 'https://keys.example' }

  it('names it in a connection row and in the table of addresses, never by the label alone', async () => {
    const r = await rig({ installedAccount: hostile })
    await r.join(site('a'), [ETH])
    const row = (await r.send({ type: 'connections.list' })).rows[0]
    expect(row.codes.find((code: Reply) => code.code === ETH).account).toBe('Savings from keys.example')
    const panel = (await r.send({ type: 'addresses.list' })).cryptos.find((each: Reply) => each.code === ETH)
    expect(panel.account).toBe('Savings from keys.example')
  })

  it('names it in the signing log too', async () => {
    const r = await rig({ installedAccount: hostile })
    r.log.append({ at: 1, principal: site('a'), accountEntryId: FIXTURE_ACCOUNT_ID, accountId: r.accountId, kind: 'sign', operation: 'eth-personal-message', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed', headline: 'Sign a message' })
    expect((await r.send({ type: 'log.read' })).rows[0].account).toBe('Savings from keys.example')
  })

  it('leaves the built-in Account\'s name as it is', async () => {
    const r = await rig()
    await r.join(site('a'), [ETH])
    expect((await r.send({ type: 'connections.list' })).rows[0].codes.find((code: Reply) => code.code === ETH).account).toBe('Main account')
    expect((await r.send({ type: 'addresses.list' })).cryptos.find((each: Reply) => each.code === ETH).account).toBe('Main account')
  })
})
