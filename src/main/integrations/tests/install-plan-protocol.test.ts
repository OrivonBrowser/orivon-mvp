// The plan of a site that offers a protocol: which hostings it runs under, which schemes it may claim, the grant it asks, and that a
// protocol is added to the browser and never run for its own site alone.
import { describe, expect, it } from 'vitest'
import type { Integration, ProtocolIntegration } from '../../../contracts/index.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import type { InstallPlan } from '../install-plan.js'
import { SHA, manifestRead, planDeps } from './plan-support.js'
import { ORIGIN, OTHER_ORIGIN, installed, seeded } from './support.js'

const protocol = (schemes: readonly string[] = ['fixproto'], over: Partial<ProtocolIntegration> = {}): ProtocolIntegration =>
  ({ type: 'protocol', id: 'fix', name: 'Fix', schemes, entry: 'protocol.html', ...over })

async function planOf (integrations: readonly Integration[], over: Parameters<typeof planDeps>[1] = {}): Promise<InstallPlan> {
  const result = await buildInstallPlan(planDeps(manifestRead(integrations), over).deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}

const codesOf = async (declaration: Integration, over: Parameters<typeof planDeps>[1] = {}): Promise<string[]> =>
  (await planOf([declaration], over)).items.flatMap((item) => item.refusals.map((refusal) => refusal.code))

describe('a protocol in a plan', () => {
  it('has one row for each scheme it lists, and the grant of its type worded with them', async () => {
    const plan = await planOf([protocol(['fixproto', 'otherproto'])])
    const [item] = plan.items
    expect(item?.refusals).toEqual([])
    expect(item?.entries.map((entry) => entry.key)).toEqual(['fixproto', 'otherproto'])
    expect(item?.grants).toEqual([{ id: 'protocol', risk: 6, words: 'Serves the pages of fixproto:// and otherproto:// addresses in your browser, with no check by Orivon of what it sends, and connects to any public server on the internet', optional: false }])
  })

  it('has a row of Load sites from for each row it declares, after the one for each scheme, as an install adds them', async () => {
    const plan = await planOf([protocol(['web3'], { loadRows: [{ record: 'web3', note: 'not checked' }, { record: 'web3', id: 'second', note: 'not checked' }] })])
    const [item] = plan.items
    expect(item?.refusals).toEqual([])
    expect(item?.entries.map((entry) => entry.key)).toEqual(['web3', 'web3', 'web3'])
    expect(item?.entries.map((entry) => 'row' in entry ? entry.row : undefined)).toEqual([undefined, { record: 'web3' }, { record: 'web3', id: 'second' }])
    expect((await planOf([protocol(['web3'])])).items[0]?.entries.map((entry) => 'row' in entry)).toEqual([false])
  })

  it('names every scheme it lists in the question, the fifth and the last of them as the first', async () => {
    const plan = await planOf([protocol(['fixproto', 'docs', 'wiki', 'media', 'hidden', 'tg', 'zoommtg', 'steamgames'])])
    const words = plan.items[0]?.grants[0]?.words ?? ''
    for (const scheme of ['fixproto', 'docs', 'wiki', 'media', 'hidden', 'tg', 'zoommtg', 'steamgames']) expect(words, scheme).toContain(`${scheme}://`)
    expect(words).not.toMatch(/\bmore\b/)
    expect(plan.items[0]?.refusals).toEqual([])
  })

  it('lists no more schemes than the question reads in full, and says so in words when it lists more', async () => {
    const plan = await planOf([protocol(['xa', 'xb', 'xc', 'xd', 'xe', 'xf', 'xg', 'xh', 'xi'])])
    const refusals = plan.items[0]?.refusals ?? []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['too-many-schemes'])
    expect(refusals[0]?.words).toBe('Fix lists 9 address schemes, and an integration may list at most 8, so that the question that asks about them can name each one.')
    expect(await codesOf(protocol(['xa', 'xb', 'xc', 'xd', 'xe', 'xf', 'xg', 'xh']))).toEqual([])
  })

  it('is refused for too many schemes on the fly and at an update as it is at an install', () => {
    const { deps } = planDeps(manifestRead(undefined))
    const context = { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined }
    const nine = ['xa', 'xb', 'xc', 'xd', 'xe', 'xf', 'xg', 'xh', 'xi']
    expect(checkDeclaration(protocol(nine), context).map((refusal) => refusal.code)).toEqual(['too-many-schemes'])
    expect(checkDeclaration(protocol(nine), { ...context, onTheFly: true }).map((refusal) => refusal.code)).toEqual(['too-many-schemes'])
  })

  it('is runnable hosted as a page or as a component, and in no other way', async () => {
    expect(await codesOf(protocol())).toEqual([])
    expect(await codesOf(protocol(['fixproto'], { hosting: 'page' }))).toEqual([])
    expect(await codesOf(protocol(['fixproto'], { hosting: 'component', module: 'p.wasm', hash: SHA }))).toEqual([])
    const plan = await planOf([protocol(['fixproto'], { hosting: 'data' })])
    expect(plan.items[0]?.refusals.map((refusal) => refusal.code)).toEqual(['not-runnable'])
    expect(plan.items[0]?.refusals[0]?.words).toBe('This version of Orivon cannot run protocol integrations yet.')
  })

  it('names a page to run when it is hosted as one, whatever a test build skips', async () => {
    const { entry: _, ...bare } = protocol()
    expect(await codesOf(bare)).toEqual(['no-page'])
    expect(await codesOf(bare, { skipRunnableGate: true })).toEqual(['no-page'])
  })
})

const STORAGE = 'rpc.mainnet.ethstorage.io:9545'

describe('the servers a protocol reaches, in a plan', () => {
  const net = (...needs: readonly { server: string, optional?: boolean, why: string }[]): Partial<ProtocolIntegration> => ({ net: needs })

  it('adds a grant for each server beside the grant of the type, naming it and carrying its why', async () => {
    const plan = await planOf([protocol(['fixproto'], net({ server: STORAGE, optional: true, why: 'Fetches files kept in EthStorage.' }, { server: 'index.example:443', why: 'Lists names.' }))])
    const grants = plan.items[0]?.grants ?? []
    expect(grants.map((grant) => grant.id)).toEqual(['protocol', `net:${STORAGE}`, 'net:index.example:443'])
    expect(grants[1]).toEqual({ id: `net:${STORAGE}`, risk: 5, words: `Connects to ${STORAGE}`, optional: true, startsOff: true, own: true, detail: 'Off until you turn it on. Fix says: "Fetches files kept in EthStorage."' })
    expect(grants[2]).toEqual({ id: 'net:index.example:443', risk: 5, words: 'Connects to index.example:443', optional: false, own: true, detail: 'Fix says: "Lists names."' })
  })

  it('asks nothing for a server when the declaration names none', async () => {
    expect((await planOf([protocol()])).items[0]?.grants.map((grant) => grant.id)).toEqual(['protocol'])
  })

  it('refuses nothing for a server: the reader already holds it to its grammar', async () => {
    expect(await codesOf(protocol(['fixproto'], net({ server: STORAGE, optional: true, why: 'x' })))).toEqual([])
  })
})

describe('the schemes a protocol may claim', () => {
  it.each(['https', 'http', 'data', 'file', 'about', 'blob', 'mailto', 'chrome', 'orivon', 'orivonid', 'orvint', 'orvints', 'devtools', 'javascript', 'magnet', 'bitcoin', 'nostr', 'ftp', 'ws', 'wss', 'tel', 'urn', 'crx'])('is refused the scheme %s, which the internet or Orivon already uses', async (scheme) => {
    expect(await codesOf(protocol([scheme]))).toEqual(['reserved-scheme'])
  })

  it.each(['chrome-extension', 'orivon-internal', 'orvint-gui', 'view-source'])('is refused the scheme %s as one that cannot be an address host label, before it is held against the reserved ones', async (scheme) => {
    expect(await codesOf(protocol([scheme]))).toEqual(['bad-scheme'])
  })

  it('is refused for one reserved scheme among several, and the words name that one', async () => {
    const plan = await planOf([protocol(['fixproto', 'https', 'otherproto'])])
    const refusals = plan.items[0]?.refusals ?? []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['reserved-scheme'])
    expect(refusals[0]?.words).toBe('https is not an address scheme an integration can serve here: the internet or Orivon already uses it.')
  })

  it.each(['web3', 'hyper', 'dat', 'ssb', 'dweb', 'lbry', 'ens', 'matrix', 'ar', 'otpauth', 'steam', 'ethereum', 'ssh', 'git'])('may claim %s: IANA lists it as provisional or not at all, and an app that opens its links is asked about before the row takes them', async (scheme) => {
    expect(await codesOf(protocol([scheme]))).toEqual([])
  })

  it.each(['Web3', '3web', 'web-3', 'web_3', 'web3:', 'a'.repeat(32), ''])('is refused the scheme %j, which cannot be the label of an address host', async (scheme) => {
    const { deps } = planDeps(manifestRead(undefined))
    const context = { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined }
    expect(checkDeclaration(protocol([scheme]), context).map((refusal) => refusal.code)).toEqual(['bad-scheme'])
  })

  it('is checked for its schemes on the fly and at an update as it is at an install', () => {
    const { deps } = planDeps(manifestRead(undefined))
    const context = { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined }
    expect(checkDeclaration(protocol(['https']), context).map((refusal) => refusal.code)).toEqual(['reserved-scheme'])
  })

  it('may be claimed by two sites: the plan of the second raises no refusal for the row the first holds', async () => {
    const held = seeded(installed(protocol(), 'fixproto', OTHER_ORIGIN))
    const taken = { ...planDeps(manifestRead(undefined)).deps.integrations, entries: () => held }
    expect(await codesOf(protocol(), { integrations: taken })).toEqual([])
  })
})

describe('a protocol run for its own site alone', () => {
  const alone = () => {
    const { deps } = planDeps(manifestRead(undefined))
    return { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined, onTheFly: true as const }
  }

  it('is not refused for being run alone: the checks of an installed protocol are the checks of one run for its site', () => {
    expect(checkDeclaration(protocol(), alone()).map((refusal) => refusal.code)).toEqual([])
  })

  it('is refused for a scheme the browser or the internet keeps, as an installed one is', () => {
    expect(checkDeclaration(protocol(['https']), alone()).map((refusal) => refusal.code)).toEqual(['reserved-scheme'])
  })
})
