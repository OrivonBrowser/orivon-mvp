// The door a scope's host answers through, the sheet and the steps behind a page's link to a scheme its site serves for the pages it opens, and the ends of a scope.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProtocolIntegration } from '../../../contracts/index.js'
import { createProtocolScopes } from '../../../integrations/protocol-scopes.js'
import type { ProtocolScopes } from '../../../integrations/protocol-scopes.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { OnTheFly, OnTheFlyOffer } from '../on-the-fly.js'
import { addToBrowserScheme, createProtocolOffer, protocolOfferQuestion, protocolSummaryOf, scopeToAdd, withProtocolScopes } from '../protocol-on-the-fly.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ORIGIN = 'https://fixa.eth'
const PRINCIPAL = 'integration:https://fixa.eth#fix'

const offer = (over: Partial<OnTheFlyOffer> = {}): OnTheFlyOffer => ({
  declarationId: 'fix', declarationHash: 'hash1', name: 'Fixture protocol', codes: ['PROTOCOL_0_1'], level: 2,
  protocol: { schemes: ['fixproto'], loadingScreen: { title: 'Reading' } }, ...over
})

function scopesTable (): ProtocolScopes {
  let counter = 0
  return createProtocolScopes({ token: () => `token${String(++counter).padStart(17, '0')}`, handle: () => `s${String(counter).padStart(5, '0')}` })
}

const provider = (id: string): CodeProvider => ({ id, name: id, codes: ['PROTOCOL_0_1'], call: async () => undefined }) as unknown as CodeProvider

function inner (log: string[] = []): OnTheFly {
  const none = async (): Promise<void> => undefined
  return {
    offersFor: async () => [], choose: () => true, startChosen: () => {}, chosen: () => false,
    providersFor: (code, caller, wide) => {
      log.push(`providersFor ${code} ${String(caller)} ${String(wide(undefined))}`)
      return caller === ORIGIN ? [provider(PRINCIPAL), provider('integration:https://fixa.eth#other')] : []
    },
    prepare: none, hostSpecOf: () => null, declaredOf: () => undefined, runningOf: () => undefined,
    reconcile: async () => { log.push('reconcile') }, recheck: none,
    forget: async (origin) => { log.push(`forget ${origin}`) }, forgetChoice: (principal) => { log.push(`forgetChoice ${principal}`) },
    principalsOf: () => [], sites: () => [], forgetAll: async () => { log.push('forgetAll') }, endAll: async () => { log.push('endAll') }
  }
}

const site = { origin: ORIGIN, declarationId: 'fix', name: 'Fixture protocol', scheme: 'fixproto', followsNames: false, site: 'https://fixa.eth' }

describe('the door the verifier asks a scope\'s row through', () => {
  it('lists the provider of each live scope, for the verifier and the protocol code alone, whatever a browser-wide provider answers', () => {
    const scopes = scopesTable()
    const log: string[] = []
    const door = withProtocolScopes(inner(log), scopes, () => false)
    expect(door.providersFor('PROTOCOL_0_1', 'internal:verifier', () => true)).toEqual([])
    scopes.open(site, 7)
    expect(door.providersFor('PROTOCOL_0_1', 'internal:verifier', () => true).map((found) => found.id)).toEqual([PRINCIPAL])
    expect(log.at(-1)).toBe(`providersFor PROTOCOL_0_1 ${ORIGIN} false`)
  })

  it('lists nothing to any other caller or code, and leaves the rest of the door as it was', () => {
    const scopes = scopesTable()
    scopes.open(site, 7)
    const log: string[] = []
    const door = withProtocolScopes(inner(log), scopes, () => false)
    expect(door.providersFor('PROTOCOL_0_1', 'internal:browser', () => true)).toEqual([])
    expect(door.providersFor('PROTOCOL_0_1', ORIGIN, () => true).map((found) => found.id)).toEqual([PRINCIPAL, 'integration:https://fixa.eth#other'])
    expect(door.providersFor('NAMES_0_1', 'internal:verifier', () => true)).toEqual([])
  })

  it('ends the scopes of a site with the site\'s choices, of one declaration with that choice, and every scope with the rest', async () => {
    const scopes = scopesTable()
    const log: string[] = []
    const door = withProtocolScopes(inner(log), scopes, () => false)
    scopes.open(site, 7)
    await door.forget(ORIGIN)
    expect(scopes.live()).toEqual([])
    scopes.open(site, 7)
    door.forgetChoice(PRINCIPAL)
    expect(scopes.live()).toEqual([])
    scopes.open(site, 7)
    await door.forgetAll()
    expect(scopes.live()).toEqual([])
    scopes.open(site, 7)
    await door.endAll()
    expect(scopes.live()).toEqual([])
    expect(log).toEqual([`forget ${ORIGIN}`, `forgetChoice ${PRINCIPAL}`, 'forgetAll', 'endAll'])
  })

  it('ends the scope of an integration the person added, and leaves the scope of one they did not', async () => {
    const scopes = scopesTable()
    const door = withProtocolScopes(inner(), scopes, (principal) => principal === PRINCIPAL)
    scopes.open(site, 7)
    scopes.open({ ...site, declarationId: 'second', scheme: 'otherproto' }, 8)
    await door.reconcile()
    expect(scopes.live().map((scope) => scope.scheme)).toEqual(['otherproto'])
  })
})

describe('what an offer says of a protocol declaration', () => {
  const declared = (capabilities?: Record<string, unknown>): ProtocolIntegration => ({ type: 'protocol', id: 'fix', name: 'Fixture protocol', schemes: ['fixproto'], followsNames: true, loadingScreen: { title: 'Reading' }, ...(capabilities === undefined ? {} : { capabilities }) }) as unknown as ProtocolIntegration

  it('says the schemes and the words, and that it reaches a program on this computer when it connects to a loopback port or listens on one', () => {
    expect(protocolSummaryOf(declared())).toEqual({ schemes: ['fixproto'], followsNames: true, loadingScreen: { title: 'Reading' } })
    expect(protocolSummaryOf(declared({ net: { tcp: { connect: ['localhost:24451'] } } }))).toMatchObject({ reachesNode: true })
    expect(protocolSummaryOf(declared({ net: { tcp: { listen: { local: ['24451'] } } } }))).toMatchObject({ reachesNode: true })
  })

  it('says nothing of a node for a declaration that reaches public hosts only', () => {
    expect(protocolSummaryOf(declared({ net: { https: { connect: ['gateway.example:443'] }, tcp: { connect: ['peer.example:443'] } } }))).not.toHaveProperty('reachesNode')
  })
})

describe('the sheet', () => {
  it('asks to open the scheme\'s addresses with the integration from the site, only for the pages it opens, with the site\'s score', () => {
    const question = protocolOfferQuestion('fixproto', offer(), ORIGIN)
    expect(question).toMatchObject({ kind: 'consent', message: 'Open fixproto:// addresses with Fixture protocol from fixa.eth?', detail: 'Only for pages opened from fixa.eth, while it is open.', origin: 'fixa.eth', badge: { level: 2 }, buttons: ['Cancel', 'Open'], cancelId: 0, guarded: [1] })
  })

  it('draws no badge when the score is not known, and Not rated when there is none to give', () => {
    expect(protocolOfferQuestion('fixproto', offer({ level: undefined }), ORIGIN).badge).toBeUndefined()
    expect(protocolOfferQuestion('fixproto', offer({ level: null }), ORIGIN).badge).toEqual({ level: null })
  })
})

describe('the Add to browser link', () => {
  it('names the scheme of the page it was pressed on, and nothing else', () => {
    expect(addToBrowserScheme('https://hello.fixproto.orivon/a?x=1#orivon-add-to-browser')).toBe('fixproto')
    expect(addToBrowserScheme('https://fixproto.orivon/#orivon-add-to-browser')).toBe('fixproto')
    expect(addToBrowserScheme('https://hello.fixproto.orivon/#other')).toBeUndefined()
    expect(addToBrowserScheme('https://hello.fixproto.example.com/#orivon-add-to-browser')).toBeUndefined()
    expect(addToBrowserScheme('https://a.b.fixproto.orivon/#orivon-add-to-browser')).toBeUndefined()
    expect(addToBrowserScheme('http://hello.fixproto.orivon/#orivon-add-to-browser')).toBeUndefined()
    expect(addToBrowserScheme('not a url')).toBeUndefined()
  })
})

describe('what may raise the Add to browser question', () => {
  function held (): { scopes: ProtocolScopes, ask: (over?: { tab?: number, served?: boolean, personInput?: boolean }) => unknown } {
    const scopes = scopesTable()
    scopes.open(site, 7)
    return { scopes, ask: (over = {}) => scopeToAdd('fixproto', over.tab ?? 9, { scopes, servedByRow: () => over.served === true, personInput: over.personInput ?? true })?.origin }
  }

  it('is the scope a tab outside every scope pressed, with a click or a key the person just made in that tab', () => {
    expect(held().ask()).toBe(ORIGIN)
  })

  it('is nothing when the fragment was set with no click or key of the person, as a page that opened the tab can set it', () => {
    expect(held().ask({ personInput: false })).toBeUndefined()
  })

  it('is nothing for a scheme an installed or built-in row serves, whose pages can name the fragment too', () => {
    expect(held().ask({ served: true })).toBeUndefined()
  })

  it('is nothing in a tab inside the scope, which has pages of its own, and nothing for a scheme with no scope', () => {
    const { scopes, ask } = held()
    expect(ask({ tab: 7 })).toBeUndefined()
    expect(scopeToAdd('otherproto', 9, { scopes, servedByRow: () => false, personInput: true })).toBeUndefined()
  })
})

function rig (over: { offers?: readonly OnTheFlyOffer[], kept?: boolean, answer?: QuestionResult, keeps?: boolean, opens?: boolean } = {}) {
  const scopes = scopesTable()
  const told: string[] = []
  const asked: QuestionSpec[] = []
  const chosen: string[] = []
  const opened: string[] = []
  const ended: string[] = []
  let endLast: (() => void) | undefined
  const tab = { id: 7 }
  const flow = createProtocolOffer<{ readonly id: number }>({
    onTheFly: () => ({
      offersFor: async () => over.offers ?? [offer()],
      choose: (origin, made, refused) => { chosen.push(`${origin}#${made.declarationId}`); if (over.keeps === false) refused?.('The file could not be written.'); return over.keeps !== false },
      chosen: () => over.kept === true
    }),
    scopes,
    ask: async (_tab, spec) => { asked.push(spec); return over.answer ?? { response: 1, checkboxChecked: false, clicked: true } },
    open: (url) => { opened.push(url); return over.opens === false ? undefined : { id: 8 } },
    servedUrl: (url) => scopes.claimOf('fixproto') === undefined ? undefined : url.replace('fixproto://', 'https://').replace(/^https:\/\/([^/]*)/, 'https://$1.fixproto.orivon'),
    endsWith: (origin, end) => { ended.push(origin); endLast = end },
    tell: (title, message) => { told.push(`${title}: ${message}`) }
  })
  return { flow, scopes, told, asked, chosen, opened, ended, tab, end: () => endLast?.() }
}

describe('a page\'s link to a scheme its site serves for the pages it opens', () => {
  it('asks once, keeps the choice, claims the scheme for the site\'s pages and opens the address in a tab beside, which is the scope\'s alone', async () => {
    const { flow, scopes, asked, chosen, opened, tab, ended } = rig()
    expect(await flow.offer('fixproto', 'fixproto://hello/a', { tab, origin: ORIGIN })).toBe(true)
    expect(asked).toHaveLength(1)
    expect(chosen).toEqual([`${ORIGIN}#fix`])
    expect(opened).toEqual(['https://hello.fixproto.orivon/a'])
    expect(scopes.scopeOfTab(8)?.scheme).toBe('fixproto')
    expect(scopes.scopeOfTab(tab.id)).toBeUndefined()
    expect(scopes.claims()[0]).toMatchObject({ scheme: 'fixproto', onlyFrom: 'fixa.eth', loadingScreen: { title: 'Reading' } })
    expect(ended).toEqual([ORIGIN])
  })

  it('claims the scheme as one that reaches a node when the offer says so, and as no such claim when it does not', async () => {
    const reaching = rig({ offers: [offer({ protocol: { schemes: ['fixproto'], reachesNode: true } })] })
    expect(await reaching.flow.offer('fixproto', 'fixproto://hello', { tab: reaching.tab, origin: ORIGIN })).toBe(true)
    expect(reaching.scopes.claims()[0]).toMatchObject({ scheme: 'fixproto', reachesNode: true })
    const plain = rig()
    expect(await plain.flow.offer('fixproto', 'fixproto://hello', { tab: plain.tab, origin: ORIGIN })).toBe(true)
    expect(plain.scopes.claims()[0]).not.toHaveProperty('reachesNode')
  })

  it('does not ask again for a choice kept for exactly the declaration the site makes now', async () => {
    const { flow, asked, scopes, tab } = rig({ kept: true })
    expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(true)
    expect(asked).toHaveLength(0)
    expect(scopes.live()).toHaveLength(1)
  })

  it('does nothing, and takes the link, when the person cancels the sheet', async () => {
    const { flow, scopes, chosen, opened, tab } = rig({ answer: { response: 0, checkboxChecked: false } })
    expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(true)
    expect([chosen, opened, scopes.live()]).toEqual([[], [], []])
  })

  it('says the choice was not kept, with the store\'s words, and opens nothing', async () => {
    const { flow, scopes, opened, told, tab } = rig({ keeps: false })
    expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(true)
    expect(opened).toEqual([])
    expect(scopes.live()).toEqual([])
    expect(told).toEqual(['Fixture protocol was not chosen: The file could not be written. The site\'s own integration will not run.'])
  })

  it('leaves the link to the next answer when the site offers nothing for the scheme: another scheme, none declared, or a declaration that is not a protocol', async () => {
    const { protocol: _, ...plain } = offer()
    for (const offers of [[offer({ protocol: { schemes: ['otherproto'] } })], [], [plain]]) {
      const { flow, scopes, asked, tab } = rig({ offers })
      expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(false)
      expect([asked, scopes.live()]).toEqual([[], []])
    }
  })

  it('ends the scope again when no tab opened, and tells the person', async () => {
    const { flow, scopes, told, tab } = rig({ opens: false })
    expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(true)
    expect(scopes.live()).toEqual([])
    expect(told[0]).toContain('fixproto:// did not open')
  })

  it('refuses a scheme another site\'s scope serves now, and says whose it is', async () => {
    const { flow, scopes, told, opened, tab } = rig({ kept: true })
    scopes.open({ ...site, origin: 'https://fixb.eth', site: 'https://fixb.eth' }, 9)
    expect(await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })).toBe(true)
    expect(opened).toEqual([])
    expect(told[0]).toContain('https://fixb.eth serves fixproto:// addresses for its own pages now')
  })

  it('ends the scope with the site\'s last page', async () => {
    const { flow, scopes, tab, end } = rig({ kept: true })
    await flow.offer('fixproto', 'fixproto://hello', { tab, origin: ORIGIN })
    expect(scopes.live()).toHaveLength(1)
    end()
    expect(scopes.live()).toEqual([])
  })

  it('opens a link a page of the site follows while its scope serves the scheme beside it, in the scope, and no other link', async () => {
    const { flow, scopes, opened, tab } = rig({ kept: true })
    scopes.open(site, 9)
    expect(flow.openScoped('fixproto://other', { tab, origin: ORIGIN })).toBe(true)
    expect(opened).toEqual(['https://other.fixproto.orivon'])
    expect(scopes.scopeOfTab(8)).toBeDefined()
    expect(flow.openScoped('otherproto://x', { tab, origin: ORIGIN })).toBe(false)
    expect(flow.openScoped('fixproto://other', { tab, origin: 'https://fixb.eth' })).toBe(false)
    expect(flow.openScoped('fixproto://other', { tab: { id: 9 }, origin: ORIGIN })).toBe(false)
  })
})
