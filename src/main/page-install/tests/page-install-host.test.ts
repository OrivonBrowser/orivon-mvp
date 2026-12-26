import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { InstallBegin } from '../../../broker/transport/install-host.js'
import type { InstallRunRequest, InstallRunResult } from '../../integrations/install-runner.js'
import type { PageSheetAsk } from '../../integrations/page-install.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { spellingOfThePackages } from '../../browsing/tests/scheme-spelling.test-helpers.js'
import type { Spelling } from '../../browsing/tests/scheme-spelling.test-helpers.js'
import { scoreDeclaration } from '../../integrations/tests/install-rig.js'
import { createPageInstallHost } from '../page-install-host.js'
import type { PageInstallDeps } from '../page-install-host.js'
import type { SheetAnswer } from '../install-sheet-overlay.js'
import { capturedAsk } from './ask-fixture.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V0_AS_V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const ADDRESS = `ipfs://${CID}`
const SHA = `sha256:${'ab'.repeat(32)}`
const PAGE = 'https://store.example'
let added: PageSheetAsk
let updated: PageSheetAsk

beforeAll(async () => {
  claimIpfsAndSwarm()
  added = (await capturedAsk()).ask
  updated = (await capturedAsk({ held: [scoreDeclaration()], version: '1.1.0' })).ask
})

afterAll(() => { releaseSchemes() })

interface Setup {
  readonly deps: PageInstallDeps
  readonly host: ReturnType<typeof createPageInstallHost>
  readonly spent: ReturnType<typeof vi.fn>
  readonly gaveBack: ReturnType<typeof vi.fn>
  readonly installs: InstallRunRequest[]
  readonly ask: ReturnType<typeof vi.fn<PageInstallDeps['ask']>>
  readonly tell: ReturnType<typeof vi.fn<PageInstallDeps['tell']>>
  readonly leave: Array<() => void>
  readonly log: ReturnType<typeof vi.fn>
  /** What the integrations were asked to spell. */
  readonly spelled: Spelling['asked']
}

function setup (over: { answer?: SheetAnswer, offered?: PageSheetAsk, result?: (request: InstallRunRequest) => Promise<InstallRunResult>, deps?: Partial<PageInstallDeps> } = {}): Setup {
  const spent = vi.fn()
  const gaveBack = vi.fn()
  const installs: InstallRunRequest[] = []
  const leave: Array<() => void> = []
  const log = vi.fn()
  const spelling = spellingOfThePackages()
  const ask = vi.fn<PageInstallDeps['ask']>(async () => over.answer ?? 'add')
  const tell = vi.fn<PageInstallDeps['tell']>()
  const window = {} as ShellWindow
  const deps: PageInstallDeps = {
    privateSession: false,
    tabOf: () => ({ window, tabId: 't1' }),
    personInput: () => true,
    spendInput: () => { spent(); return gaveBack },
    installer: () => ({
      install: async (request) => {
        installs.push(request)
        if (over.result !== undefined) return await over.result(request)
        const yes = await request.page?.sheet(over.offered ?? added)
        return yes === true ? { outcome: 'installed', ids: [], bundleHash: undefined } : { outcome: 'cancelled' }
      }
    }),
    callerFor: (sender) => ({ contents: () => sender }) as DialogCaller,
    watch: (_sender, onLeave) => { leave.push(onLeave); return () => {} },
    ask,
    tell,
    spell: spelling.spell,
    log,
    ...over.deps
  }
  return { deps, host: createPageInstallHost(deps), spent, gaveBack, installs, ask, tell, leave, log, spelled: spelling.asked }
}

function call (over: Partial<InstallBegin> & { address?: string, sha256?: string, package?: string } = {}): InstallBegin {
  const { address, sha256, package: named, ...rest } = over
  return { origin: PAGE, request: { address: address ?? ADDRESS, sha256: sha256 ?? SHA, ...(named === undefined ? {} : { package: named }) }, sender: {}, stillOn: () => true, abandoned: new AbortController().signal, ...rest }
}

describe('a request to install, in main', () => {
  it('adds the package when the person presses Add, and says so in the bubble', async () => {
    const s = setup()
    expect(await s.host.begin(call({ package: 'com.example.pkg' }))).toBe('installed')
    expect(s.installs).toHaveLength(1)
    expect(s.installs[0]).toMatchObject({ hintedUrl: `https://${CID}.ipfs.orivon/`, askedBy: PAGE, page: { cid: CID, sha256: SHA, package: 'com.example.pkg', askedBy: PAGE } })
    expect(s.ask).toHaveBeenCalledTimes(1)
    expect(s.ask.mock.calls[0]?.[2]).toMatchObject({ mode: 'add', title: 'Add "Example package" to Orivon?', askedBy: 'Asked by https://store.example' })
    expect(s.tell).toHaveBeenCalledWith(expect.anything(), { name: 'Example package', picture: undefined, did: 'added', package: 'com.example.pkg', hasGui: false })
    expect(s.spent).toHaveBeenCalledTimes(1)
    expect(s.gaveBack).not.toHaveBeenCalled()
  })

  it('hands the install the page that asked, which says by which way its files are read', async () => {
    const s = setup()
    const sender = {}
    await s.host.begin(call({ sender }))
    expect(s.installs[0]?.caller?.contents?.()).toBe(sender)
  })

  it('updates, for a package whose held version the page asked for, and the bubble says it was updated', async () => {
    const s = setup({ offered: updated })
    expect(await s.host.begin(call())).toBe('updated')
    expect(s.ask.mock.calls[0]?.[2]).toMatchObject({ mode: 'update', change: '1.0.0 -> 1.1.0' })
    expect(s.tell.mock.calls[0]?.[1]).toMatchObject({ did: 'updated' })
  })

  it('adds nothing when the person presses Cancel, and shows no bubble', async () => {
    const s = setup({ answer: 'cancel' })
    expect(await s.host.begin(call())).toBe('cancelled')
    expect(s.tell).not.toHaveBeenCalled()
    expect(s.gaveBack).not.toHaveBeenCalled()
  })

  it('adds nothing when the sheet is dismissed', async () => {
    expect(await setup({ answer: 'dismiss' }).host.begin(call())).toBe('cancelled')
  })

  it('does not tell the page that a bubble that could not be drawn was a failure', async () => {
    const s = setup()
    s.tell.mockImplementation(() => { throw new Error('no window') })
    expect(await s.host.begin(call())).toBe('installed')
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('no window'))
  })
})

describe('a package made only of an extension, whose own question is the one put', () => {
  const extensionsAsked = { title: 'Blocker', package: 'com.example.pkg', hasGui: false, update: false }

  it('is told as added, with the bubble, and keeps the press spent', async () => {
    const s = setup({ result: async () => ({ outcome: 'installed', ids: [], bundleHash: undefined, extensionsAsked }) })
    expect(await s.host.begin(call())).toBe('installed')
    expect(s.tell).toHaveBeenCalledWith(expect.anything(), { name: 'Blocker', picture: undefined, did: 'added', package: 'com.example.pkg', hasGui: false })
    expect(s.gaveBack).not.toHaveBeenCalled()
  })

  it('counts each time it is turned away, as a sheet turned away is counted', async () => {
    const s = setup({ result: async () => ({ outcome: 'cancelled', extensionsAsked }) })
    const sender = {}
    const outcomes: string[] = []
    for (let at = 0; at < 4; at++) outcomes.push(await s.host.begin(call({ sender })))
    expect(outcomes).toEqual(['cancelled', 'cancelled', 'cancelled', 'refused'])
    expect(s.installs).toHaveLength(3)
  })
})

describe('what is refused with nothing shown', () => {
  const refused = async (s: Setup, over: Parameters<typeof call>[0] = {}): Promise<void> => {
    expect(await s.host.begin(call(over))).toBe('refused')
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.installs).toEqual([])
  }

  it('is a call with no fresh press of the person in that tab, which spends nothing', async () => {
    const s = setup({ deps: { personInput: () => false } })
    await refused(s)
    expect(s.spent).not.toHaveBeenCalled()
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('no press'))
  })

  it('is a call in a private window, and the press is given back', async () => {
    const s = setup({ deps: { privateSession: true } })
    await refused(s)
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('private window'))
  })

  it('is a call whose sender is no tab', async () => {
    const s = setup({ deps: { tabOf: () => undefined } })
    await refused(s)
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
  })

  it('is a call before the install of this browser is there', async () => {
    const s = setup({ deps: { installer: () => undefined } })
    await refused(s)
  })

  it('is an address that is no immutable address, and a hash that is no bundle hash', async () => {
    for (const address of [`ipfs://${CID}/index.html`, 'ipfs://vitalik.eth', 'https://example.com', `ipns://${CID}`, 'bzz://swarm.eth']) {
      await refused(setup(), { address })
    }
    for (const sha256 of ['', 'sha256:abc', SHA.toUpperCase(), SHA.slice(7)]) {
      await refused(setup(), { sha256 })
    }
  })

  it('is a private window or a hash that is no hash, which ask the integration of the address nothing', async () => {
    const priv = setup({ deps: { privateSession: true } })
    await refused(priv, { address: `ipfs://${CID_V0}` })
    expect(priv.spelled).toEqual([])
    const hash = setup()
    expect(await hash.host.begin(call({ address: `ipfs://${CID_V0}`, sha256: 'sha256:abc' }))).toBe('refused')
    expect(hash.spelled).toEqual([])
    expect(hash.gaveBack).toHaveBeenCalledTimes(1)
  })

  it('is an address its integration does not spell, the press given back', async () => {
    const s = setup({ deps: { spell: async () => undefined } })
    expect(await s.host.begin(call({ address: `ipfs://${CID_V0}` }))).toBe('refused')
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('not well formed'))
  })

  it('is a package or hash the files do not match, whatever the runner finds: no sheet, nothing added, the press given back', async () => {
    const s = setup({ result: async () => ({ outcome: 'refused', refusals: [{ code: 'page-hash-differs', words: 'no' }] as never }) })
    expect(await s.host.begin(call())).toBe('refused')
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
    expect(s.tell).not.toHaveBeenCalled()
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('page-hash-differs: no'))
  })

  it('is a request the install fails on, answered refused and logged', async () => {
    const s = setup({ result: async () => { throw new Error('disk full') } })
    expect(await s.host.begin(call())).toBe('refused')
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })
})

describe('a question or notice of the browser\'s closed with nothing added', () => {
  const declined = async (): Promise<InstallRunResult> => ({ outcome: 'cancelled', declined: true })

  it('uses the press, and counts as a dismissal of the site\'s', async () => {
    const s = setup({ result: declined })
    for (let i = 0; i < 3; i++) expect(await s.host.begin(call())).toBe('cancelled')
    expect(s.gaveBack).not.toHaveBeenCalled()
    expect(await s.host.begin(call())).toBe('refused')
    expect(s.installs).toHaveLength(3)
  })

  it('does not count when the page or its tab ended the call', async () => {
    let abandoned = new AbortController()
    const s = setup({ result: async () => { abandoned.abort(); return await declined() } })
    for (let i = 0; i < 4; i++) {
      abandoned = new AbortController()
      expect(await s.host.begin(call({ abandoned: abandoned.signal }))).toBe('cancelled')
    }
    expect(s.installs).toHaveLength(4)
  })
})

describe('one sheet per tab', () => {
  it('turns a second call from the same tab away while the first sheet is open, and the first still ends well', async () => {
    let press: (answer: SheetAnswer) => void = () => {}
    const s = setup()
    s.ask.mockImplementation(async () => await new Promise<SheetAnswer>((resolve) => { press = resolve }))
    const sender = {}
    const first = s.host.begin(call({ sender }))
    await vi.waitFor(() => { expect(s.ask).toHaveBeenCalledTimes(1) })
    expect(await s.host.begin(call({ sender }))).toBe('refused')
    expect(s.ask).toHaveBeenCalledTimes(1)
    press('add')
    expect(await first).toBe('installed')
    s.ask.mockImplementation(async () => 'cancel')
    expect(await s.host.begin(call({ sender }))).toBe('cancelled')
  })

  it('lets another tab have its own sheet at the same time', async () => {
    const s = setup()
    const waiting: Array<(answer: SheetAnswer) => void> = []
    s.ask.mockImplementation(async () => await new Promise<SheetAnswer>((resolve) => { waiting.push(resolve) }))
    const [one, two] = [s.host.begin(call()), s.host.begin(call())]
    await vi.waitFor(() => { expect(waiting).toHaveLength(2) })
    for (const press of waiting) press('cancel')
    expect(await Promise.all([one, two])).toEqual(['cancelled', 'cancelled'])
  })
})

describe('an origin the person keeps turning away', () => {
  it('is refused silently after three Cancels, from any tab, with no sheet and the press given back', async () => {
    const s = setup({ answer: 'cancel' })
    for (let i = 0; i < 3; i++) expect(await s.host.begin(call())).toBe('cancelled')
    expect(s.ask).toHaveBeenCalledTimes(3)
    expect(await s.host.begin(call())).toBe('refused')
    expect(s.ask).toHaveBeenCalledTimes(3)
    expect(s.installs).toHaveLength(3)
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('silenced'))
  })

  it('counts Escape as a dismissal as well', async () => {
    const s = setup({ answer: 'dismiss' })
    for (let i = 0; i < 3; i++) await s.host.begin(call())
    expect(await s.host.begin(call())).toBe('refused')
  })

  it('does not count another origin\'s turns, nor an Add', async () => {
    const s = setup({ answer: 'cancel' })
    for (let i = 0; i < 3; i++) await s.host.begin(call())
    expect(await s.host.begin(call({ origin: 'https://other.example' }))).toBe('cancelled')
    const adds = setup()
    for (let i = 0; i < 5; i++) expect(await adds.host.begin(call())).toBe('installed')
  })

  it('does not count a sheet the page or the tab ended', async () => {
    const s = setup({ answer: 'gone' })
    for (let i = 0; i < 5; i++) expect(await s.host.begin(call())).toBe('cancelled')
  })
})

describe('an address read as its integration spells it', () => {
  it('asks the integration for the spelling, as the page that asked, and installs from the origin of what it answered', async () => {
    const s = setup()
    expect(await s.host.begin(call({ address: `ipfs://${CID_V0}` }))).toBe('installed')
    expect(s.spelled).toEqual([{ scheme: 'ipfs', name: CID_V0, partition: PAGE }])
    expect(s.installs[0]).toMatchObject({ hintedUrl: `https://${CID_V0_AS_V1}.ipfs.orivon/`, page: { cid: CID_V0_AS_V1 } })
  })

  it('asks the integration nothing for a content identifier in its own spelling', async () => {
    const s = setup()
    expect(await s.host.begin(call())).toBe('installed')
    expect(s.spelled).toEqual([])
  })

  it('shows nothing, and gives the press back, for a call that ended while its address was read', async () => {
    const stop = new AbortController()
    const s = setup({ deps: { spell: async () => { stop.abort(); return CID_V0_AS_V1 } } })
    expect(await s.host.begin(call({ address: `ipfs://${CID_V0}`, abandoned: stop.signal }))).toBe('cancelled')
    expect(s.installs).toEqual([])
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
  })
})

describe('the limits of an ask come before the address is read', () => {
  it('asks the integration nothing for an origin that was turned away three times, and gives the press back', async () => {
    const s = setup({ answer: 'cancel' })
    for (let i = 0; i < 3; i++) expect(await s.host.begin(call())).toBe('cancelled')
    expect(await s.host.begin(call({ address: `ipfs://${CID_V0}` }))).toBe('refused')
    expect(s.spelled).toEqual([])
    expect(s.gaveBack).toHaveBeenCalledTimes(1)
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('silenced'))
  })

  it('asks the integration nothing for a tab that has a sheet open', async () => {
    let press: (answer: SheetAnswer) => void = () => {}
    const s = setup()
    s.ask.mockImplementation(async () => await new Promise<SheetAnswer>((resolve) => { press = resolve }))
    const sender = {}
    const first = s.host.begin(call({ sender }))
    await vi.waitFor(() => { expect(s.ask).toHaveBeenCalledTimes(1) })
    expect(await s.host.begin(call({ sender, address: `ipfs://${CID_V0}` }))).toBe('refused')
    expect(s.spelled).toEqual([])
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('busy'))
    press('add')
    expect(await first).toBe('installed')
  })

  it('holds the tab\'s one ask while the integration is asked, so a second press of the tab asks nobody', async () => {
    let answerSpelling: (spelled: string) => void = () => {}
    let asked = 0
    const s = setup({ deps: { spell: async () => { asked++; return await new Promise<string>((resolve) => { answerSpelling = resolve }) } } })
    const sender = {}
    const first = s.host.begin(call({ sender, address: `ipfs://${CID_V0}` }))
    await vi.waitFor(() => { expect(asked).toBe(1) })
    expect(await s.host.begin(call({ sender, address: `ipfs://${CID_V0}` }))).toBe('refused')
    expect(asked).toBe(1)
    answerSpelling(CID_V0_AS_V1)
    expect(await first).toBe('installed')
  })

  it('frees the tab, and counts no dismissal, when the integration spells nothing for the address', async () => {
    const s = setup()
    const sender = {}
    for (let i = 0; i < 4; i++) expect(await s.host.begin(call({ sender, address: 'ipfs://notacontentid' }))).toBe('refused')
    expect(s.spelled).toHaveLength(4)
    expect(s.log).not.toHaveBeenCalledWith(expect.stringContaining('busy'))
    expect(s.log).not.toHaveBeenCalledWith(expect.stringContaining('silenced'))
    expect(await s.host.begin(call({ sender }))).toBe('installed')
  })

  it('frees the tab when the call ended while its address was read', async () => {
    const stop = new AbortController()
    const s = setup({ deps: { spell: async () => { stop.abort(); return CID_V0_AS_V1 } } })
    const sender = {}
    expect(await s.host.begin(call({ sender, address: `ipfs://${CID_V0}`, abandoned: stop.signal }))).toBe('cancelled')
    expect(await s.host.begin(call({ sender }))).toBe('installed')
  })
})

describe('a sheet whose page has gone', () => {
  it('is taken away when the call ends, and answers as if the person had not chosen', async () => {
    const stop = new AbortController()
    const s = setup()
    s.ask.mockImplementation(async (_w, _t, _v, signal) => await new Promise<SheetAnswer>((resolve) => { signal.addEventListener('abort', () => { resolve('gone') }) }))
    const result = s.host.begin(call({ abandoned: stop.signal }))
    await vi.waitFor(() => { expect(s.ask).toHaveBeenCalledTimes(1) })
    stop.abort()
    expect(await result).toBe('cancelled')
    expect(s.tell).not.toHaveBeenCalled()
  })

  it('is taken away when the tab shows another document', async () => {
    const s = setup()
    s.ask.mockImplementation(async (_w, _t, _v, signal) => await new Promise<SheetAnswer>((resolve) => { signal.addEventListener('abort', () => { resolve('gone') }) }))
    const result = s.host.begin(call())
    await vi.waitFor(() => { expect(s.leave).toHaveLength(1) })
    await vi.waitFor(() => { expect(s.ask).toHaveBeenCalledTimes(1) })
    s.leave[0]?.()
    expect(await result).toBe('cancelled')
  })

  it('is never shown for a page the tab has already left', async () => {
    const s = setup()
    expect(await s.host.begin(call({ stillOn: () => false }))).toBe('cancelled')
    expect(s.ask).not.toHaveBeenCalled()
  })
})
