// The shapes `orivon.use` is built from, shared by the broker (which decides what a page may call), the
// transport (which carries a page's request and call) and main (which asks the person and routes a call).
// Nothing here performs I/O.

import type { CallContext } from '../standards/call-context.js'
import type { Section } from '../standards/floors.js'
import type { CodeGrant, DailyBudget, GivenUnder, ThroughBudget } from './grants/code-grant-storage.js'
import type { Principal } from './policy/principal.js'

export type { StandardRegistryView } from '../standards/registry.js'

/**
 * The person's switch on each standard, as the broker reads it: a standard whose switch is off is not served to any caller that asks for one of its
 * codes, and a grant already held for it waits, unchanged, until the switch is on again. Main's, because the switch is a row of its registry.
 */
export interface StandardSwitch {
  /** Whether the standard defined by the module `moduleCode` is switched on now. False when that cannot be read, so a switch nobody can read is off. Read at every ask and never kept. */
  readonly isOn: (moduleCode: string) => boolean
  /** Told of each ask the switch refused, with the code of the standard that was off, for the report. Never the caller or the code the caller used. */
  readonly refused?: (code: string) => void
}

/** One group of one code as the person is asked about it. */
export interface PlanGroup {
  readonly id: string
  /** The plain-words line the prompt shows. */
  readonly words: string
  /** The module's risk raised to its section's floor. */
  readonly risk: number
  readonly section: Section
  readonly alreadyGranted: boolean
  /** The person switched this group off in a question this visit, so it is not asked again until the visit ends. Absent when not. */
  readonly declined?: boolean
}

export interface PlanCode {
  /** The code as the page asked for it. */
  readonly code: string
  /**
   * True when a module defines the code and has a group a page may use. An unknown code, a browser-only
   * code and a code none of whose groups survive the page's narrowing are all `false` with no groups, so
   * the prompt for them is the same generic row.
   */
  readonly known: boolean
  readonly groups: readonly PlanGroup[]
  /** The person answered Not now, for this code or for the visit, and the site's last document has not closed since. */
  readonly declined: boolean
}

/** What to ask the person for one `orivon.use` call. Built without consulting any provider. */
export interface CodeGrantPlan {
  readonly origin: string
  /** One entry per distinct code, in the order first asked. */
  readonly codes: readonly PlanCode[]
  /** True when some code that was not declined has nothing granted yet, so the person must be asked. */
  readonly unasked: boolean
}

export type CodeGrantDecision = 'not-now' | 'this-time' | 'remembered'

/** What the person answered: how long, and which groups of which asked code they left on. */
export interface CodeGrantAnswer {
  readonly decision: CodeGrantDecision
  /** `budgets` holds the daily budget the person set for a metered group among `groups`, a number or no limit; a metered group left out of it gets the default of the holder's kind: for a site and an extension a number, for an integration no limit. */
  readonly groups: ReadonlyArray<{
    readonly code: string
    readonly groups: readonly string[]
    readonly budgets?: Readonly<Record<string, DailyBudget>>
    /**
     * For a group among `groups` that is not metered but is answered by an integration that spends a metered group: the most the site may use of
     * that group in a day through such integrations, as the person settled it in the question. Only a site's grant keeps it; a group not among
     * `groups`, a number that is no budget (no limit included) and a group that is itself metered keep nothing. Set by main's question, never by a page.
     */
    readonly through?: Readonly<Record<string, ThroughBudget>>
  }>
  /** Whether the page that showed the question had been loaded from a source Orivon checked. Set by main's asker, never read from a page; recorded with each group allowed. */
  readonly givenUnder?: GivenUnder
}

/**
 * The page that asked, as the transport builds it from the sending WebContents and never from a payload: what main needs to
 * draw the question in that page's tab and to know the page is still there. The same fields as the caller of
 * `app.requestGrant`, declared here because that one lives in a file that imports this one.
 */
export interface CodeGrantCaller {
  /** The window holding the asking tab now, or undefined when it cannot be resolved. */
  readonly window: () => unknown
  /** True while the tab's top frame is still on `origin` and the tab has not been closed. */
  readonly stillOn: (origin: string) => boolean
  /** An opaque identity for the tab, compared only by `===`. */
  readonly id?: unknown
  /** An opaque identity for the document now in the tab, new for each document the tab shows and compared only by `===`: a join of calls keyed by it never joins a call of the page before. */
  readonly document?: unknown
  /** The asking tab's `WebContents`, opaque here: the question is drawn in its panel. */
  readonly contents?: () => unknown
}

/**
 * Main's prompt. Resolves the answer; rejects when the person never answers. `caller` is the page that asked: the question is
 * drawn in its tab, and the dispatcher records an answer only if `caller.stillOn(origin)` holds when it arrives. For a page nobody sees (an app's forked child) the asker draws the question in the site's own tab and ends it with that tab's page (`src/main/consent/hidden-page-caller.ts`); the dispatcher's check then covers only the hidden page. `abandoned`
 * aborts at the request's own budget, and the asker must settle then, because the frame's question place is held until it does;
 * it settles when the page leaves too, as that page no longer wants an answer. When a queued question's turn comes, re-run
 * `broker.use.plan` and show nothing when it is no longer `unasked` (an Allow or a Not now answered it meanwhile); the
 * dispatcher then answers each code from what is granted.
 */
export type CodeGrantAsker = (origin: string, plan: CodeGrantPlan, caller: CodeGrantCaller, abandoned: AbortSignal) => Promise<CodeGrantAnswer>

/** Where grants came from, recorded with each row. */
export interface GrantContext {
  readonly askedAtInstall?: boolean
  readonly givenUnder?: GivenUnder
  /** The answer is the person's to an `orivon.use` question: a group it offered that the answer leaves off is declined for the visit. */
  readonly declineLeftOff?: boolean
}

/** One call to a code's function, with everything the browser (never the page) decided about it. */
export interface UseCall extends CallContext {
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  /**
   * Set only by the host of an integration, for a call the integration made with `UseOptions.proof`; a page's call never carries it, so a page is never told whether
   * a provider proves. The call then resolves to a `ProvedAnswer` where it would resolve to the bare value.
   */
  readonly proof?: 'with' | 'only'
}

/** What `UseRouter.call` resolves to for a call made with `proof`: the value the call would have resolved to, and what the provider that answered said of it. */
export interface ProvedAnswer {
  readonly value: unknown
  readonly proven: boolean
  /** The block the provider said it proved the answer at, when it named one; only with `proven`. */
  readonly block?: number
}

/**
 * What the router gives the asker of a function that streams its result: the answer one read at a time. The router reads the
 * provider only when `next` asks, so a provider that is faster than its reader waits for it.
 */
export interface RoutedStream {
  /**
   * The next item as `{ done: false, value }`, or `{ done: true, value }` with the final value after the last one. Reads are taken one at a
   * time, in order. A read rejects, once, with the `OrivonError` that ended the stream (a failure of a call, as `CodeStream` says); every
   * read after that, and every read after `cancel`, gives `{ done: true, value: undefined }`.
   */
  next (): Promise<IteratorResult<unknown, unknown>>
  /** Ends the stream from the asker's side and reaches the provider. Does nothing once the stream has ended. */
  cancel (): void
}

/** Main's router. A call rejects with an `OrivonError`: `unavailable`, `timeout`, `denied`, `limit`, `invalid` or `closed`. */
export interface UseRouter {
  hasProvider (code: string, caller: Principal): boolean
  /**
   * Resolves once the providers of `code` that are being decided now have been decided (a provider is added once the rows it answers from have been read), and never rejects; undefined
   * when nothing is being decided for `code`. A request for a code the page holds that no provider answers yet waits for it once, as far as its own end. A router with nothing to decide leaves it out.
   */
  settling? (code: string): Promise<void> | undefined
  /** A function the module declares as one that streams is refused `'invalid'` here: it is called through `stream`. */
  call (call: UseCall, abandoned: AbortSignal): Promise<unknown>
  /**
   * A call of a function the module declares as one that streams its result (`'invalid'` for any other). Resolves once the provider has
   * sent its first item, or has ended, and rejects as a call does until then, the providers of the person's order being tried as for a call;
   * after that the stream is the provider's and only the stream's own failures end it. `abandoned` aborts when the asker no longer wants it:
   * the stream ends `'closed'`, or `'denied'` when the signal's reason is a `'denied'` error, as when the grant is taken back. A router that
   * carries no streams leaves it out, and a function that streams is then answered `'unavailable'`.
   */
  stream?(call: UseCall, abandoned: AbortSignal): Promise<RoutedStream>
}

/** What the person answered when asked again about grants a page whose document came over plain HTTP is about to use. */
export interface HeldUseAnswer {
  /** The person did not let the page keep what it asked about: Not now or any way out but a press of Load. Everything asked about is already taken back. */
  readonly refused: boolean
  /** The codes a group was taken back from, by a switch left off or by a refusal. */
  readonly takenBack: readonly string[]
}

/**
 * The re-ask of a code grant at its use: a grant given while a site's files were checked is asked about again when a page that came over plain
 * HTTP, which anyone on the path can change, is about to use it. Main's: it knows how the page's document was served and which grants the load-time
 * hold would ask about (`src/main/verifier/unchecked-source.ts`). The transport only puts the question where a frame has one open at a time.
 */
export interface HeldUse {
  /** Whether a request for `codes` (narrowed to `groups` when the page narrowed) from this page asks anything; `justGranted` is what this request's own question just allowed, which is not asked about again.  Synchronous, so a request that asks nothing takes no question place. */
  readonly needed: (origin: string, caller: CodeGrantCaller, codes: readonly string[], groups: readonly string[] | undefined, justGranted?: CodeGrantAnswer['groups']) => boolean
  /** Puts the question and applies the answer: grants switched off or refused are taken back, the rest are kept as given under plain HTTP. Rejects `closed` when the page leaves or the question is withdrawn. */
  readonly ask: (origin: string, codes: readonly string[], groups: readonly string[] | undefined, caller: CodeGrantCaller, abandoned: AbortSignal, justGranted?: CodeGrantAnswer['groups']) => Promise<HeldUseAnswer>
}

/** What `use.request` and `use.call` need from main: its standards service, of which the transport reads only the router a page reaches. */
export interface UseCtx {
  readonly askCodeGrant?: CodeGrantAsker | undefined
  readonly heldUse?: HeldUse | undefined
  readonly standards?: { readonly useRouter: UseRouter } | undefined
}

/** What the transport builds a page's handle from: the code and the names of the functions its granted groups hold. */
export interface CodeHandleSpec {
  readonly code: string
  readonly functions: readonly string[]
  /** The functions among `functions` whose result is a stream, so the handle returns a `CodeStream` for them. Absent when none is. */
  readonly streams?: readonly string[]
  /** The functions among `functions` that declare no deadline (an Account's, which waits for a person) or ask the person before each call. The page sets no clock of its own on a call to one. Absent when there is none. */
  readonly noDeadline?: readonly string[]
}

/** A call the broker let through. `release` frees its in-flight slot and is safe to call twice. */
export interface UseAuthorization {
  readonly caller: Principal
  readonly code: string
  readonly fn: string
  /** Milliseconds since the epoch: now plus the function's own deadline, never more than `USE_LIMITS.maxCallMs`; `NO_DEADLINE` (`Infinity`) for a function that declares none, or that asks the person first. */
  readonly deadlineAt: number
  /** False once the group was revoked, so a result that arrives late can still be refused. */
  stillGranted (): boolean
  /** Aborts when the group stops being granted (a revoke, the end of an Only this time row, forgetting the site), so work already started is withdrawn rather than finished for a site that no longer holds the grant. */
  readonly signal: AbortSignal
  release (): void
}

/** A call the router started under a daily budget: it says what the call may use while it runs, and what it used when the call is over. */
export interface BudgetTicket {
  /** The most this call may use, held against the budget until it is counted or released: a further call is refused once the day and the held amounts reach it. */
  hold (amount: number): void
  /** Lets go of what is held: the call used nothing, or is over. */
  release (): void
  /** Adds what the call used to today's total, once: a second call does nothing. A call that is never counted used nothing. */
  count (amount: number): void
}

/** What one holder has used today of one metered group, for `orivon://report`: numbers and a kind, never a name, an address or content. */
export interface BudgetReading {
  /** Who held the grant, or `site-through-integration` for what a site used of an integration's group through it: the use is the site's, the budget the figure it is held to. */
  readonly kind: 'site' | 'integration' | 'extension' | 'site-through-integration'
  /** The code of the module that defines the group. */
  readonly code: string
  readonly group: string
  readonly used: number
  /** The largest budget the holder's grants of the group give (no limit is the largest), or null when it holds none now. For a site's use through an integration, the figure the site is held to, or null when the integration's grant has gone. */
  readonly budget: DailyBudget | null
  /** Calls refused today for a spent budget. Refusals are the integration's, so a site's use through it counts none. */
  readonly refused: number
  /**
   * Whether the budget is a figure the person set (`set`) or what the browser gives when none was (`unasked`: the default of the holder's kind). For a site's use
   * through an integration, the figure the person set for the site or the share it is held to when none was set. Absent when the holder's grant has gone.
   */
  readonly figure?: 'set' | 'unasked'
}

/** What one holder has of one metered group, for the pages where the person sees and sets its budget. */
export interface BudgetHolding {
  /** The code of the module that defines the group, which is what a count is kept under. */
  readonly code: string
  readonly group: string
  /** What the budget is counted in ("tokens"). */
  readonly unit: string
  /** The largest budget the holder's grants of the group give: a number, or no limit, which is larger than any. */
  readonly budget: DailyBudget
  /** Used today, and calls refused today for a spent budget. */
  readonly used: number
  readonly refused: number
}

/**
 * What one site has used today of one metered group an integration holds, through that integration, against what it may use: for the line the
 * site's panel in Settings draws. It names neither the site nor the integration; main knows both and words the line.
 */
export interface BudgetThrough {
  /** The code of the module that defines the group, which is what a count is kept under. */
  readonly code: string
  readonly group: string
  /** What the budget is counted in ("tokens"). */
  readonly unit: string
  /** What the site has used of the group through the integration today. */
  readonly used: number
  /** The most the site may use of it through the integration in a day: the figure its grants give, else the share of the integration's budget a site not asked is held to. */
  readonly budget: number
  /** Whether `budget` is a figure the person set for the site (in its question or in Settings), and not the share it is held to when none was set. */
  readonly set: boolean
  /** The integration's own budget of the group, which the share is taken of; no limit when it has none. */
  readonly holderBudget: DailyBudget
}

/**
 * The figure of a site that a refused call reached: the site's own daily budget of a metered group, or the figure it is held to for what it uses of
 * the group through the integration that answers it. Main's alone: it is what the browser asks the person about, and a page never learns it.
 */
export interface SpentBudget {
  /** `own`: the site's budget of the group. `through`: the figure the site is held to through an integration. */
  readonly kind: 'own' | 'through'
  /** The site, by its origin. */
  readonly site: string
  /** The code of the module that defines the group, which is what a count is kept under. */
  readonly code: string
  readonly group: string
  /** The figure the day's use reached. */
  readonly budget: number
  /** What the site has used today against it, which may pass the figure by the calls that were under way when it was crossed. */
  readonly used: number
}

/** How many budgets the person has set this run, by who holds the grant: counts only, for `orivon://report`. */
export interface BudgetChangeCount {
  readonly kind: 'site' | 'integration' | 'extension'
  readonly changes: number
}

/**
 * The daily budgets of metered groups as the router needs them. Main's alone: the router is given it, no transport calls it, and a
 * page never learns its budget or its total.
 */
export interface UseBudgets {
  /**
   * Called for a call of a metered function, before any provider is asked. Throws `limit` with `platformCode` `BUDGET_REASON` once
   * what the holder has used today of the group has reached the budget of its grant, and `denied` for a holder with no such grant.
   * `caller` is the principal that holds the grant: a site, an integration or an extension; anything else throws `internal`.
   * `root` is the origin that started the chain a nested call serves, when it is not the caller: the call is refused as well once that
   * origin has spent its share of the budget through the caller, and counted under it as well as under the caller's total.
   */
  open (caller: Principal, code: string, group: string, root?: string): BudgetTicket
  /**
   * What `open` with the same arguments refuses for, when the figure it reached is a site's: a site's own budget, or the figure the site `root` is held
   * to through the integration `caller`. Undefined when `open` would not refuse, and when it refuses for any other figure (an integration's or an extension's
   * own budget, or a root that is not a site): the person is not asked about those. Read at once after a refusal, never to decide one.
   */
  spent (caller: Principal, code: string, group: string, root?: string): SpentBudget | undefined
  /** Takes back the refusal `open` counted for a call that then went on because the person raised the figure, so the calls refused for the limit are those that were. */
  unrefuse (caller: Principal, code: string, group: string): void
  /** Today's use of every holder that has used a metered group or been refused one. */
  readings (): readonly BudgetReading[]
  /**
   * The metered groups a holder has been granted, one for each module code and group, with today's use against the budget: a site given
   * by its origin, an integration by its principal. Main's alone, for the Settings and Integrations pages; no transport calls it.
   */
  holdings (holder: string): readonly BudgetHolding[]
  /**
   * Changes the budget of a holder's grants of a group, whichever code or profile of the module they were given under, so the count the
   * group shares has one budget. `code` is the module's. Whether the holder had such a grant; throws `invalid` for a value that is neither a
   * budget nor no limit. Main's alone, for the pages where the person sets it; no transport calls it.
   */
  change (holder: string, code: string, group: string, dailyBudget: DailyBudget): boolean
  /**
   * What `site` has used today through `integration` of each metered group the integration holds, against the most it may use: one entry for each
   * module code and group, ordered by code and group. The site is given by its origin and the integration by its principal. Main's alone, for the
   * site's panel in Settings; no transport calls it. Throws `internal` for a holder that is not a site and for a principal that is not an integration's.
   */
  through (site: string, integration: string): readonly BudgetThrough[]
  /**
   * Sets the figure a site is held to for the metered group `group` of the module `code`, on every row of the site that is not metered itself, so it applies
   * to every integration that spends the group for the site from the next call on, whatever larger figure another row gave. The day's use is kept. `code` is
   * the module's own. Whether the site held a row to carry it, and the module meters the group. Throws `invalid` for a value that is not a whole daily budget
   * (never no limit: a site through an integration is always capped) and `internal` for a holder that is not a site. Main's alone; no transport calls it.
   */
  changeThrough (site: string, code: string, group: string, dailyBudget: number): boolean
  /** The budgets the person has set this run, by kind of holder. In memory only: a restart starts the count again. */
  changes (): readonly BudgetChangeCount[]
}

export interface BrokerUseMethods {
  plan (origin: string, codes: readonly string[], groups?: readonly string[]): CodeGrantPlan
  /** Records the answer for the groups that were in `plan` and are still groups a page may use. Not now ends all asking for the visit. */
  grant (origin: string, plan: CodeGrantPlan, answer: CodeGrantAnswer, context?: GrantContext): void
  /**
   * `grant` for the principal of an integration (`integration:<origin>#<id>`), which `grant` refuses because it takes a site.
   * Main's alone, for the answer the person gave at install; throws `internal` for any other principal. No transport calls it.
   */
  grantPrincipal (principal: Principal, plan: CodeGrantPlan, answer: CodeGrantAnswer, context?: GrantContext): void
  /** Everything stored and held for an integration's or an extension's principal, its remembered grants and the stored file included. Main's alone; throws `internal` for any other principal, and when the file cannot be removed. */
  forgetPrincipal (principal: Principal): void
  /**
   * Takes one group of one code from an integration, and nothing else it holds: the person turned it off in the integration's entry. A call
   * already running on the group is withdrawn and the next is `denied`. Whether the integration held it. Main's alone; throws `internal`
   * for any other principal, and when the file cannot be written. No transport calls it.
   */
  revokePrincipal (principal: Principal, code: string, group: string): boolean
  /**
   * `granted` for the principal of an integration, which `granted` refuses because it takes a site: every code grant the integration holds now, remembered or this-time, with the daily budget each row holds (absent where the person set none, which reads as the default of an integration, no limit). Read before
   * `revokePrincipal` takes a row, so that `restorePrincipal` can put it back as it was, and to put an integration back to what its record lists without forgetting it. Main's alone; throws `internal` for any other principal, and when the integration's stored file is there and could not be read: an empty answer from it would read as no grants, and a caller that judges the person's record by it would drop what the file holds. No transport calls it.
   */
  grantedPrincipal (principal: Principal): readonly CodeGrant[]
  /**
   * Puts back groups of one code that `revokePrincipal` took from an integration a moment before, as the remembered grants they were, asked at install, whether or not the browser
   * defines the code now: a use of an undefined code is never judged, so a group taken while a standard was there is not a group a rule refuses once it is gone. The caller holds the record
   * that lists them. Taking a row takes the daily budget the person set on it, so `budgets` names the one each group held (`grantedPrincipal`, read before the take): a group it names none for
   * comes back with the default of an integration, no limit, so a caller that cannot name the budget of a group must not put it back, or a limit the person chose would read as none.
   * A group the ledger holds again by then is left as it is, its duration and its figure, because it was given since the take: the budget named for it is dropped unread, so a budget that is neither a number nor no limit
   * is `invalid` only for a group that is put back. Main's alone; throws `internal` for any other principal, `invalid` as above, and when the file cannot be written (the groups are held in memory all the same),
   * and the errors of the ledger's `grant` for a name or a count it refuses. No transport calls it.
   */
  restorePrincipal (principal: Principal, code: string, groups: readonly string[], budgets: Readonly<Record<string, DailyBudget>>): void
  /**
   * The end of an integration's run for its site (the site's last page closed): the grants it was given only this time and its Not now
   * answers go, the ones remembered stay. Main's alone; throws `internal` for any other principal. No transport calls it.
   */
  endIntegrationVisit (principal: Principal): void
  /**
   * Every row any site, integration or extension holds on `code`, on a profile of it or on a lower minor it serves, for a
   * standard whose definition is removed: a grant remembered on it would otherwise meet whatever module later defines the same
   * code. Main's alone, no transport calls it. Every principal is tried; throws `internal`, after the last, when the disk
   * refused one or could not list the stored ones, and a second call finishes the rest. `givenBack` is filled with how to give each website its rows again.
   */
  forgetCodeEverywhere (code: string, givenBack?: Array<() => void>): void
  /** The sites that hold a grant of `code` or of a profile of it, remembered or this-time. Main's alone, for finding what an Account's removal reaches; no transport calls it. */
  holders (code: string): readonly string[]
  /**
   * Changes the daily budget of a metered group a holder has been granted: a site's, given by its origin, or an integration's, given by
   * its principal. Whether the holder had the grant. Main's alone, no transport calls it; throws `invalid` for a value that is neither a budget nor no limit.
   */
  setDailyBudget (holder: string, code: string, group: string, dailyBudget: DailyBudget): boolean
  /** The daily budgets the router counts against. */
  readonly budgets: UseBudgets
  /** The principals of the integrations that hold a code grant now, remembered or this-time, whether or not any record names them. Main's alone, for finding what a set-aside of records this version cannot read frees; no transport calls it. Throws `internal` when the stored ones could not be listed. */
  integrationPrincipals (): readonly Principal[]
  /** One group, or every group of the code and of its profiles when `group` is absent; whether anything was removed. */
  revoke (origin: string, code: string, group?: string): boolean
  /**
   * The person let a page that came over `under` keep a grant they gave while the files were checked: the row is kept as it is, with that word, so a load over that
   * transport or a stronger one does not ask about it again. Main's alone, no transport calls it. Whether the row was there.
   */
  confirmGivenUnder (origin: string, code: string, group: string, under: GivenUnder): boolean
  granted (origin: string): readonly CodeGrant[]
  /**
   * Whether the site holds any code grant now, this-time or remembered. Synchronous and free of side effects, for the check made on
   * every document the site loads: it keeps no state for a site that holds nothing, and finds a grant stored on disk at the first load.
   */
  hasGrantsSync (origin: string): boolean
  declineFor (origin: string, code: string): void
  /**
   * The handle to build for a code, or null when no group of it is granted or nothing provides it. `provided`
   * is the router's answer, passed in so the broker never holds a router. `groups` narrows to what the page asked.
   */
  handleFor (origin: string, code: string, options: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null
  /**
   * `handleFor` for the principal of an integration (`integration:<origin>#<id>`), which `handleFor` refuses because it takes a site.
   * Main's alone, for the host channel; throws `internal` for any other principal. No transport calls it.
   */
  handleForPrincipal (principal: Principal, code: string, options: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null
  /**
   * Lets a call through or throws: `denied` when its group is not granted, for any reason, `unavailable` when
   * the browser holds no standards, `invalid` when the arguments break the declared shape, `limit` at
   * `USE_LIMITS.inFlightPerCode` calls in flight on that code for that caller.
   */
  authorize (origin: string, code: string, fn: string, args: readonly unknown[]): UseAuthorization
  /**
   * `authorize` for the principal of an integration, with the same refusals. Main's alone, for the host channel; throws `internal`
   * for any other principal. A call that serves a request holds its in-flight slot per (principal, `chainRoot`, code), so one
   * site's flood through an integration cannot take the slots another site's calls through it need; `chainRoot` is whom the chain
   * serves, and absent for a call on the integration's own behalf. No transport calls it.
   */
  authorizePrincipal (principal: Principal, code: string, fn: string, args: readonly unknown[], chainRoot?: string): UseAuthorization
  /** Whether a result has the shape the module declared. */
  checkResult (code: string, fn: string, value: unknown): boolean
  /**
   * Whether the person has switched off the standard that defines `code`, read at every ask: the one read of the switch, for a door that serves a
   * code without `authorize` (the score a site reads with `trust.score`, the Account's door of an integration a site runs for itself). A code no module
   * defines is not off. Main's alone: it tells a page nothing.
   */
  standardOff (code: string): boolean
  /**
   * Refuses `unavailable`, with the words of the switch and the report told, while `standardOff(code)`; nothing otherwise. For a door that has already
   * decided the caller holds the right to the code, so that only a holder is told why it waits: any other caller must be refused `denied` before this.
   */
  requireStandardOn (code: string): void
}
