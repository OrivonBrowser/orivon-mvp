// The whole path of a wallet code call, with every outside part a fake and everything the wallet owns real: the router and
// the official modules, the registry rows the build seeds, the triage, the Account of the wallet package over its own
// signer, holding one phrase. The sheet is a fake whose answer a test gives.
import { vi } from 'vitest'
import { SigningLog } from '../signing-log.js'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import type { ProviderFunctions } from '../../../trust/operation-explain.js'
import type { CodeNote, OperationMix, OperationNamed } from '../../../trust/operation-mix.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import type { StandardCode } from '../../../contracts/index.js'
import { addressOfCaip10, caip10For, evmChainNumber } from '../../../trust/operation-subject.js'
import type { OperationScore } from '../../shell/confirm-sheet/confirm-spec.js'
import { rateSubjects } from '../operation-rating.js'
import { stepReader } from '../crypto-reading.js'
import { manyCall, recordCall } from '../series-call.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { UseCall } from '../../../broker/use-contracts.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderTable } from '../../standards/standard-router.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { TEST_LISTS, testListRows } from './wallet-lists.js'
import { profile } from '../../integrations/tests/support.js'
import type { AnchorCaller, AnchoredConfirmation } from '../../shell/confirm-sheet/confirm-anchor.js'
import type { Confirmation } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec, FailureKind } from '../../shell/confirm-sheet/confirm-spec.js'
import { builtinCryptoFor } from '../builtin-cryptos.js'
import { ethMoneyOver } from './many-support-money.js'
import { createWalletCoreProviders, createWalletProviders } from '../code-providers.js'
import type { WalletProvidersDeps } from '../code-providers.js'
import type { InstalledCryptos } from '../installed-cryptos.js'
import { createNeedsSetupNotice } from '../needs-setup-notice.js'
import type { SendBook } from '../send-book.js'
import type { NameCalls } from '../name-call-context.js'
import { createNetReads } from '../net-reads.js'
import { watchSeriesGrant } from '../series-grant.js'
import { createSeriesStore } from '../series-store.js'
import type { SeriesStore } from '../series-store.js'
import type { SiteNonces } from '../site-nonces.js'
import type { SignFlowDeps } from '../sign-flow.js'
import { createTriageStore } from '../triage-store.js'
import { createWalletDecoder } from '../wallet-decode.js'
import { createWalletEvents } from '../wallet-events.js'
import { createWalletService } from '../wallet-service.js'
import { sleepOrAbort } from '../../../protocols/resolution/timing.js'
import { btcPackageCrypto, btcTestCryptoOffer, btcTestCryptoRow } from './btc-package-support.js'
import { ethPackageCrypto, ethTestCryptoOffer, ethTestCryptoRow } from './eth-package-support.js'
import { nostrPackageCrypto, nostrTestCryptoOffer, nostrTestCryptoRow } from './nostr-package-support.js'
import { PHRASE_A } from './phrases.js'
import { FIXTURE_ACCOUNT_ID, fixtureAccount, installFixtureAccount } from './test-account.js'
import { seriesGrantFake } from './series-grant-fake.js'
import { fixtureCrypto } from './one-path-support.js'

/** What spells a key in these tests: the browser's own spelling of the coin, standing in for the installed Crypto's `addressFromKey`. */
export const testSpeller = (code: string): ReturnType<typeof builtinCryptoFor> => builtinCryptoFor(code as StandardCode)

export const SITE = 'https://shop.example'
export const OTHER_SITE = 'https://other.example'
export const INTEGRATION = 'integration:https://attila.example#scores'
/** The first address of the phrase `PHRASE_A` at the MetaMask path. */
export const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
export const BTC_ADDRESS_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'

export interface FakeTab {
  readonly id: number
  origin: string
  alive: boolean
}

export interface OpenSheet {
  readonly contents: unknown
  readonly anchored: AnchorCaller | undefined
  readonly spec: ConfirmSpec
  readonly failures: string[]
  /** The kind each failure came with, in the order of `failures`; none for a failure of the Account. */
  readonly failureKinds: Array<FailureKind | undefined>
  /** The lines the wallet put under the sheet while it waited after Confirm. */
  readonly notes: string[]
  /** Whether the sheet was opened as one a payment itself asks for. */
  readonly ofPayment: boolean
  finished: number
  answer: (answer: ConfirmAnswer) => void
  /** Whether the sheet was asked to offer Cancel while the Account works. */
  readonly cancellable: boolean
  /** The person's Cancel on the waiting sheet (`cancel`), or the sheet ending with its page gone (`gone`); only a sheet asked cancellable can be interrupted. */
  interrupt: (by: 'cancel' | 'gone') => void
}

/** A notice the wallet put to the person on a tab, and the way to close it. */
export interface ShownNotice {
  readonly reason: string
  readonly origin: string
  readonly tab: unknown
  close: () => void
}

export interface CallOptions {
  readonly caller?: string
  /** The names the chain that asked carries (`UseCall.names`). */
  readonly names?: readonly string[]
  readonly onBehalfOf?: string
  /** The tab the page that called is in; none for a call no page started. */
  readonly tab?: FakeTab | undefined
  /** For a nested call: the id of the tab the chain serves. */
  readonly sender?: number
  readonly deadlineMs?: number
}

export interface FixtureOptions {
  /** The door a site's transaction takes its nonce through; the build's own when left out. */
  readonly nonces?: SiteNonces
  /** The sends the wallet's own page is making, for the one signature each asks; left out, an own send signs nothing. */
  readonly sends?: SendBook
  /** What the sheet reads of a call to a contract a name system declared; left out, such a call reads as any unknown call. */
  readonly nameCalls?: NameCalls
  /** Whether the grants a series is sent under cannot be read at all, as when the broker holds none. */
  readonly grantUnread?: boolean
  /** The records of the series sites send; the wallet's own over the fixture's node when left out, and none at all when `null`. */
  readonly series?: SeriesStore | null
  /** The Crypto the person installed in place of the build's, when the registry's active Crypto of a code is one. */
  readonly cryptos?: Pick<InstalledCryptos, 'cryptoFor'>
  /** The wallet package's three Cryptos behind the client core asks an installed Crypto through, as the browser runs; left out, the providers read with the build's own. */
  readonly newPath?: boolean
  /** Turns on the one path of the crypto codes, over these installed Cryptos; left out, the providers of `code-providers.ts` answer. */
  readonly onePath?: Pick<InstalledCryptos, 'clientFor'> & Pick<WalletProvidersDeps, 'many' | 'record' | 'declared' | 'published'>
  /** The clock the wallet counts a site's reads by; the real one when left out. */
  readonly now?: () => number
}

/** A receipt the fixture's node answers for a transaction that was mined at once and succeeded. */
export const MINED = { transactionHash: `0x${'11'.repeat(32)}`, blockHash: `0x${'22'.repeat(32)}`, blockNumber: 10, status: 1, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] }

export async function walletFixture (options: FixtureOptions = {}) {
  const { account, accountId, jobs: signerJobs, add: addAccount } = fixtureAccount(PHRASE_A)
  const operate = vi.spyOn(account, 'accountOperate')
  const cipher = vi.spyOn(account, 'accountCipher')

  const integrations = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  integrations.seedBuiltIns([...describeBuiltins({ modules: OFFICIAL_MODULES }), ethTestCryptoRow(), btcTestCryptoRow(), nostrTestCryptoRow(), ...testListRows()])
  installFixtureAccount(integrations)
  const triage = createTriageStore({ log: () => {} })
  const events = createWalletEvents()
  const registry = createStandardRegistry(OFFICIAL_MODULES)
  /** The Cryptos and lists an Account is placed against, as the wallet reads them from the installed integrations. */
  const installed = async (): Promise<{ cryptos: ReturnType<typeof ethTestCryptoOffer>[], lists: typeof TEST_LISTS }> => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer(), nostrTestCryptoOffer()], lists: TEST_LISTS })
  const service = createWalletService({
    entries: () => integrations.entries(),
    accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: account }],
    triage,
    kindOf: (code) => registry.asView().lookup(code)?.kind,
    installed,
    speller: testSpeller,
    events
  })

  const tabs = new Map<number, FakeTab>()
  const newTab = (id: number, origin = SITE): FakeTab => {
    const tab = { id, origin, alive: true }
    tabs.set(id, tab)
    return tab
  }

  const sheets: OpenSheet[] = []
  const auto: { answer: ConfirmAnswer | undefined, ignoreAbort: boolean } = { answer: undefined, ignoreAbort: false }
  const open = (contents: unknown, anchored: AnchorCaller | undefined, spec: ConfirmSpec, signal?: AbortSignal, ofPayment = false, cancellable = false): Confirmation & AnchoredConfirmation => {
    let settle: (answer: ConfirmAnswer) => void = () => {}
    const answer = new Promise<ConfirmAnswer>((resolve) => { settle = resolve })
    let interrupt: (by: 'cancel' | 'gone') => void = () => {}
    const interrupted = new Promise<'cancel' | 'gone'>((resolve) => { interrupt = resolve })
    const sheet: OpenSheet = { contents, anchored, spec, failures: [], failureKinds: [], notes: [], ofPayment, finished: 0, answer: (given) => { settle(given) }, cancellable, interrupt: (by) => { interrupt(by) } }
    sheets.push(sheet)
    // A sheet that ignored the abort would still hand the call a Confirm; the wallet must not sign for it.
    signal?.addEventListener('abort', () => { if (!auto.ignoreAbort) settle('cancelled') }, { once: true })
    if (auto.answer !== undefined) setTimeout(() => { sheet.answer(auto.answer as ConfirmAnswer) }, 0)
    return { answer, ...(cancellable ? { interrupted } : {}), failed: async (reason, kind) => { sheet.failures.push(reason); sheet.failureKinds.push(kind) }, note: (words) => { sheet.notes.push(words) }, finish: () => { sheet.finished += 1; if (!auto.ignoreAbort) settle('cancelled') } }
  }

  const scores = new Map<string, number>()
  const scored: string[] = []
  /** What the providers explain of a contract, and what the first calls it, by its CAIP-10 identifier; a contract with a level or without one. */
  const explains = new Map<string, readonly ProviderFunctions[]>()
  const named = new Map<string, OperationNamed>()
  /** What each provider asked says of a contract, by its CAIP-10 identifier. Left out, every provider that explains the contract judged it at its level, or has no score for it when it has none. */
  const voices = new Map<string, readonly MixProvider[]>()
  /** How the lookup by a contract's code figured in its score, by its CAIP-10 identifier; left out, the address answered. */
  const codes = new Map<string, CodeNote>()
  const said: string[] = []
  /** The Accounts the flow counted a lie against, by the id of their registry row. */
  const struck: Array<{ entryId: string, reason: string }> = []
  const flow: SignFlowDeps = {
    decode: createWalletDecoder((code) => registry.asView().lookup(code)),
    scoreOf: async (target): Promise<OperationMix> => {
      const id = caip10For(target)
      scored.push(id ?? '')
      const level = id === undefined ? undefined : scores.get(id)
      const functions = id === undefined ? [] : explains.get(id) ?? []
      const asked = [...new Set([...(level === undefined ? [] : ['Attila']), ...functions.map((each) => each.by)])]
      const providers = (id === undefined ? undefined : voices.get(id)) ?? asked.map((name, index): MixProvider => ({ name, first: index === 0, says: level === undefined ? 'not-judged' : { level } }))
      const code = id === undefined ? undefined : codes.get(id)
      const words = { functions, providers, named: id === undefined ? null : named.get(id) ?? null, ...(code === undefined ? {} : { code }) }
      return level === undefined ? { ...NOT_RATED, ...words } : { ...NOT_RATED, shown: { level, privacy: false, by: 'Attila' }, ...words }
    },
    places: { contentsById: (id) => tabs.get(id), stillOnContents: (contents, key) => { const tab = contents as FakeTab; return tab.alive && tab.origin === key } },
    openForContents: (contents, spec, options) => open(contents, undefined, spec, options?.signal, options?.ofPayment === true, options?.cancellable === true),
    askAnchored: (spec, caller, options) => open(undefined, caller, spec, undefined, false, options?.cancellable === true),
    siteScore: async () => ({ level: 3, provider: 'Attila' }),
    entryOf: (entryId) => integrations.entries().find((entry) => entry.id === entryId),
    log: new SigningLog({}),
    say: (line) => { said.push(line) },
    strike: (entryId, reason) => { struck.push({ entryId, reason }) },
    now: Date.now
  }
  const log = flow.log as SigningLog

  const reply: { eth: (fn: string, args: readonly unknown[]) => unknown, btc: (fn: string, args: readonly unknown[]) => unknown } = {
    eth: (fn) => ({ chainId: 1, getBlock: { number: 1, hash: '0x01', parentHash: '0x00', timestamp: 1, gasLimit: 30_000_000, gasUsed: 0, baseFeePerGas: '0x3b9aca00', miner: '0x0000000000000000000000000000000000000000', transactions: [] }, maxPriorityFeePerGas: '0x59682f00', feeHistory: { oldestBlock: 1, baseFeePerGas: Array(11).fill('0x3b9aca00'), gasUsedRatio: Array(10).fill(0.5), reward: Array(10).fill(['0x59682f00']) }, getTransactionCount: 0, estimateGas: 21_000, gasPrice: '0x3b9aca00', getBalance: '0x8ac7230489e80000', blockNumber: 10, getTransactionReceipt: MINED, sendRawTransaction: `0x${'ab'.repeat(32)}` } as Record<string, unknown>)[fn],
    btc: () => null
  }
  const netCalls: Array<{ code: string, fn: string }> = []
  const netProvider = (code: 'ETH_NET_0_1' | 'BTC_NET_0_1', answer: (fn: string, args: readonly unknown[]) => unknown): CodeProvider => ({
    id: `fake-${code}`, name: code, where: 'test', codes: [code],
    call: async (moduleCode, fn, args) => { netCalls.push({ code: moduleCode, fn }); return answer(fn, args) }
  })
  const ethNet = netProvider('ETH_NET_0_1', (fn, args) => reply.eth(fn, args))
  const btcNet = netProvider('BTC_NET_0_1', (fn, args) => reply.btc(fn, args))

  const logs: string[] = []
  /** The site's grant of the series group, a remembered one at first, and its pages: a test removes the grant, or closes the site's last page, which takes a this-time grant with it. */
  const grant = seriesGrantFake('remembered', SITE)
  const series = options.series === null ? undefined : options.series ?? createSeriesStore({ now: Date.now, sleep: sleepOrAbort, log: (line) => { logs.push(line) } }, { pollMs: 5, ...(options.nonces === undefined ? {} : { nonces: options.nonces }) })
  const holder: { table: ProviderTable | undefined } = { table: undefined }
  const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code, caller) => holder.table?.providersFor(code, caller) ?? [], coreFor: (code) => holder.table?.coreFor(code) ?? [] }, now: Date.now })
  const notices: ShownNotice[] = []
  const noticeAuto = { close: true }
  const providerDeps: WalletProvidersDeps = {
    service,
    partiesOf: (context) => router.partiesOf(context),
    needsSetup: createNeedsSetupNotice({
      places: flow.places,
      notice: async (reason, origin, caller, signal) => {
        await new Promise<void>((resolve) => {
          notices.push({ reason, origin, tab: caller.contents?.(), close: resolve })
          if (noticeAuto.close || signal.aborted) resolve()
          else signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      }
    }),
    reads: createNetReads({ callInternal: (...call) => router.callInternal(...call), now: options.now ?? Date.now, routedApp: () => false }),
    flow,
    log: (message) => { logs.push(message) },
    ...(options.nonces === undefined ? {} : { nonces: options.nonces }),
    ...(options.sends === undefined ? {} : { sends: options.sends }),
    ...(options.nameCalls === undefined ? {} : { nameCalls: options.nameCalls }),
    // The Ethereum, Bitcoin and Nostr Cryptos are the package's, in-process: a test that stands in for the Crypto of a code is handed it as the build's own (its `built` argument) to wrap.
    cryptos: {
      // On the one path the active Crypto holds and pays, so a transaction takes its place as it says.
      ...(options.onePath === undefined && options.newPath !== true ? {} : {
        clientFor: (options.onePath ?? fixtureCrypto({}, (code, fn, args) => {
          netCalls.push({ code, fn })
          return code === 'BTC_NET_0_1' ? reply.btc(fn, args) : reply.eth(fn, args)
        })).clientFor,
        placesFor: (code: string) => code !== 'ETH_0_1' ? undefined : ethMoneyOver((fn, args) => {
          netCalls.push({ code: 'ETH_NET_0_1', fn })
          return reply.eth(fn, args)
        })
      }),
      cryptoFor: (code, builtin, serving) => {
        const own = code === 'ETH_0_1'
          ? ethPackageCrypto({ read: (fn, args) => { netCalls.push({ code: 'ETH_NET_0_1', fn }); return reply.eth(fn, args) }, builtin: builtinCryptoFor('ETH_0_1') ?? builtin })
          : code === 'BTC_0_1' ? btcPackageCrypto({ read: (fn, args) => { netCalls.push({ code: 'BTC_NET_0_1', fn }); return reply.btc(fn, args) }, builtin: builtinCryptoFor('BTC_0_1') ?? builtin })
            : code === 'NOSTR_0_1' ? nostrPackageCrypto({ builtin: builtinCryptoFor('NOSTR_0_1') ?? builtin }) : undefined
        return options.cryptos?.cryptoFor(code, own ?? builtin, serving) ?? own
      }
    },
    ...(series === undefined ? {} : { series }),
    onePath: options.newPath === true || options.onePath !== undefined,
    ...options.onePath,
    ...(options.grantUnread === true ? {} : { seriesGrants: (principal: string, root: string) => watchSeriesGrant(grant.ports, principal, root) })
  }
  // The two answers install gives the providers (`install-wallet-codes.ts`): several signatures at once, and a finished request set down.
  const sources = { ...(options.onePath?.declared === undefined ? {} : { declared: options.onePath.declared }), ...(options.onePath?.published === undefined ? {} : { published: options.onePath.published }) }
  const rate = async (subjects: Parameters<typeof rateSubjects>[0]): Promise<OperationScore> => (await rateSubjects(subjects, async (id) => {
    const address = addressOfCaip10(id)
    const chainId = evmChainNumber(id.split(':').slice(1, 3).join(':'))
    return address === undefined || chainId === undefined ? NOT_RATED : await flow.scoreOf({ chainId, address }, SITE)
  })).score
  const answering: WalletProvidersDeps = options.newPath !== true ? providerDeps : {
    many: async (job) => await manyCall({ ...providerDeps, flow, readStep: stepReader(flow, sources), rate }, job),
    record: async (job) => recordCall(providerDeps, job),
    ...providerDeps
  }
  const wallet = createWalletProviders(answering)
  const core = createWalletCoreProviders(answering)
  const byCode = (code: string): CodeProvider[] => [...wallet, ethNet, btcNet].filter((provider) => provider.codes.includes(code))
  holder.table = { providersFor: byCode, coreFor: (code) => core.filter((provider) => provider.codes.includes(code)) }

  function call (code: string, fn: string, args: readonly unknown[] = [], options: CallOptions = {}, abandoned: AbortSignal = new AbortController().signal): Promise<unknown> {
    const { tab, onBehalfOf, sender } = options
    const caller = options.caller ?? SITE
    const nested = onBehalfOf !== undefined
    const routed: UseCall = {
      caller,
      depth: nested ? 2 : 1,
      deadlineAt: Date.now() + (options.deadlineMs ?? 60_000),
      code,
      fn,
      args: [...args],
      ...(onBehalfOf === undefined ? {} : { onBehalfOf }),
      ...(options.names === undefined ? {} : { names: options.names }),
      ...(tab === undefined ? {} : { page: { contents: () => tab, stillOn: (origin: string) => tab.alive && tab.origin === origin }, sender: tab.id }),
      ...(tab === undefined && sender !== undefined ? { sender } : {})
    }
    return router.forBroker.call(routed, abandoned)
  }

  return { providerDeps: answering, accountId, addAccount, account, operate, cipher, signerJobs, integrations, triage, installed, service, router, sheets, auto, notices, noticeAuto, newTab, tabs, scores, scored, explains, named, voices, codes, said, struck, log, reply, netCalls, call, flow, wallet, core, series, grant, logs }
}

export type WalletFixture = Awaited<ReturnType<typeof walletFixture>>

/** Gives the next sheet to open its answer. */
export async function nextSheet (fixture: Pick<WalletFixture, 'sheets'>, at = 0): Promise<OpenSheet> {
  for (let turn = 0; turn < 400; turn += 1) {
    const sheet = fixture.sheets[at]
    if (sheet !== undefined) return sheet
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('no sheet opened')
}

/** The error code a rejected call carries. */
export async function codeOf (work: Promise<unknown>): Promise<string> {
  try {
    await work
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown'
  }
}
