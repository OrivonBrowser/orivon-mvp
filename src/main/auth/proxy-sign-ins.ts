// The person's answers to proxies that ask for a sign-in, kept in memory for this run, and the questions that get them. An answer is
// given for the very proxy it was typed for and nothing else: the same transport, host, port, kind of sign-in and realm. One question is
// open for a proxy at a time, over a tab that waits for it, and whoever meets the same proxy meanwhile waits for its answer, which is
// given to nobody before the proxy has said what it makes of it (`proxy-trial.ts`). Pure: the sheet, the trial and the tabs come in.

import type { Credentials } from './auth-queue.js'
import type { ProxyWord } from './proxy-trial.js'

/** A proxy as its own challenge names it. `transport` is how it is reached: an answer given over TLS is never sent to it in the clear, and one given where it could not be told is not kept. */
export interface ProxyServer {
  readonly transport: 'http' | 'https' | 'unknown'
  readonly host: string
  readonly port: number
  /** `basic`, `digest`, `ntlm` or `negotiate`: an answer given to one is never sent in another. */
  readonly kind: string
  readonly realm: string
}

export interface ProxyAsk<Tab> {
  readonly server: ProxyServer
  /** `page`: a request of `tab`'s own page. `own`: a request of Orivon's. `node`: a connection of a local node. */
  readonly from: 'page' | 'own' | 'node'
  /** An address that is reached through the proxy, for the trial of an answer. */
  readonly url?: string
  /** The tab a `page` request is made for. */
  readonly tab?: Tab
  /** The person opened the page or loaded it again themselves, so a proxy they turned away asks again. */
  readonly opened?: boolean
  /** The number of the answer the proxy just refused. */
  readonly tried?: number
  /** Only an answer already given is wanted. */
  readonly knownOnly?: boolean
}

/** `taken`: the proxy let a request through with it. `stands`: the answer given is good, and the proxy refuses that one connection. */
export type ProxyAnswer = Credentials & { readonly revision: number, readonly taken?: true } | { readonly none: 'unanswered' | 'stands' }

export interface ProxySignInDeps<Tab> {
  /** A tab that waits for something Orivon asks the network for, or one of `others` still open, the one in front first and `besides` left out; undefined when there is none. */
  readonly waitingTab: (besides?: Tab, others?: readonly Tab[]) => Tab | undefined
  readonly same: (one: Tab, other: Tab) => boolean
  /** Whether the person sees this tab. */
  readonly inFront: (tab: Tab) => boolean
  /**
   * Shows the sign-in sheet over `tab`, and calls `done` once: with the answer, with null when the person turned it away, or with
   * undefined when the sheet went for another reason. A question after a refused answer is not the `first`, and names the `username`
   * it had. Returns what takes the sheet away.
   */
  readonly raise: (tab: Tab, server: ProxyServer, first: boolean, username: string, done: (answer: Credentials | null | undefined) => void) => () => void
  /** One request with the answer, for `url` through that proxy, given up on when `moved` fires: what the proxy says of it. Undefined where none can be made; never rejects. */
  readonly attempt?: (server: ProxyServer, answer: Credentials, url: string, moved: AbortSignal) => Promise<ProxyWord> | undefined
  /** Whether a proxy asks Orivon's own requests for a sign-in nobody gave (`asks`) may have changed. */
  readonly changed: () => void
  /** The person answered: what failed for want of it is worth trying again. */
  readonly given: () => void
  /** An answer came, or was dropped: whoever keeps one of its own asks for it again. */
  readonly renewed: () => void
  /** A line for the log, which names no proxy. */
  readonly log: (line: string) => void
}

interface Held extends Credentials {
  readonly server: ProxyServer
  readonly revision: number
  readonly taken: boolean
  /** Chromium was handed it. It asks again when a proxy refuses it, so a node's refusal then says nothing of the password. */
  used: boolean
}

/** Somebody waiting for a question's answer; `tab` for a page's own request. */
interface Waiter<Tab> { readonly node: boolean, readonly tab: Tab | undefined, readonly resolve: (answer: ProxyAnswer) => void }

interface Question<Tab> {
  readonly server: ProxyServer
  first: boolean
  username: string
  url: string | undefined
  /** The person answered, and the proxy has not said yet what it makes of it: no sheet is up. */
  tried: boolean
  tab: Tab
  /** How many tabs it has been over: a sheet no tab can show is given up on. */
  moves: number
  withdraw: () => void
  readonly waiting: Array<Waiter<Tab>>
}

const UNANSWERED: ProxyAnswer = { none: 'unanswered' }
const MAX_MOVES = 5
/** How many proxies that went unanswered are remembered: whether any did is all that is asked. */
const MAX_UNANSWERED = 20
/** The proxy itself, whatever it asks for: what the person turns away. */
const addressOf = ({ host, port }: ProxyServer): string => JSON.stringify([host.toLowerCase(), port])
const keyOf = ({ transport, host, port, kind, realm }: ProxyServer): string => JSON.stringify([transport, host.toLowerCase(), port, kind.toLowerCase(), realm])

export class ProxySignIns<Tab> {
  private readonly held = new Map<string, Held>()
  private readonly questions = new Map<string, Question<Tab>>()
  /** The addresses of proxies the person turned away since they last opened a page. */
  private readonly turnedAway = new Set<string>()
  /** The addresses of proxies a request of Orivon's own, or a node's connection, met and has no answer for: by address, since a proxy may name another realm in each challenge. */
  private readonly unanswered = new Set<string>()
  private revision = 0

  constructor (private readonly deps: ProxySignInDeps<Tab>) {}

  /** Whether a proxy asks Orivon's own requests for a sign-in nobody has given. */
  asks (): boolean {
    return this.unanswered.size > 0
  }

  async ask (ask: ProxyAsk<Tab>): Promise<ProxyAnswer> {
    const key = keyOf(ask.server)
    const node = ask.from === 'node'
    const held = this.held.get(key)
    if (held !== undefined && ask.tried !== held.revision) return this.handOver(held, node)
    if (held !== undefined && (held.used || held.taken) && node) return { none: 'stands' }
    // Refused, so it is never sent again, by anybody: a password tried over and over locks an account.
    if (this.held.delete(key)) this.deps.renewed()
    if (ask.knownOnly === true) return UNANSWERED
    const address = addressOf(ask.server)
    if (ask.from !== 'page') this.note(address)
    if (ask.opened === true) this.turnedAway.delete(address)
    const open = this.questions.get(key)
    if (open === undefined) {
      // A node says what kind and realm it was asked for: it raises no second sheet for a proxy that has one up.
      const refused = this.turnedAway.has(address) || (node && [...this.questions.values()].some(({ server }) => addressOf(server) === address))
      const tab = refused ? undefined : ask.tab ?? this.deps.waitingTab()
      if (tab === undefined) return UNANSWERED
      const question: Question<Tab> = { server: ask.server, first: ask.tried === undefined, username: held?.username ?? '', url: ask.url, tried: false, tab, moves: 0, withdraw: () => {}, waiting: [] }
      this.questions.set(key, question)
      this.raise(key, question, tab)
    } else {
      open.url ??= ask.url
      if (ask.tab !== undefined) this.follow(key, open, ask.tab)
    }
    // A sheet no tab could show has ended its question by now.
    const question = this.questions.get(key)
    return question === undefined ? UNANSWERED : await new Promise<ProxyAnswer>((resolve) => { question.waiting.push({ node, tab: ask.tab, resolve }) })
  }

  /**
   * A page Orivon asks the network for is loading. One the person opened may ask once more for a proxy they turned away. Whether a
   * proxy went unanswered until now, which is forgotten: if it still asks, the next request meets it again.
   */
  pageLoading (byPerson: boolean): boolean {
    if (byPerson) this.turnedAway.clear()
    const tab = this.questions.size === 0 ? undefined : this.deps.waitingTab()
    if (tab !== undefined) for (const [key, question] of [...this.questions]) this.follow(key, question, tab)
    // One with its question up is asking still.
    const asking = new Set([...this.questions.values()].map(({ server }) => addressOf(server)))
    const over = [...this.unanswered].filter((address) => !asking.has(address))
    for (const address of over) this.unanswered.delete(address)
    if (over.length > 0) this.deps.changed()
    return over.length > 0
  }

  /** A tab shows another page now: what its last one asked is over, and so is a question above it, unless the tab `waits` still. */
  tabChanged (tab: Tab, waits: boolean): void {
    for (const [key, question] of [...this.questions]) {
      for (const waiter of question.waiting.filter((one) => one.tab !== undefined && this.deps.same(one.tab, tab))) {
        question.waiting.splice(question.waiting.indexOf(waiter), 1)
        waiter.resolve(UNANSWERED)
      }
      if (waits || question.tried || !this.deps.same(question.tab, tab)) continue
      question.withdraw()
      this.answered(key, question, undefined)
    }
  }

  /** The person looks at this tab now: a question it waits for comes to it. */
  tabShown (tab: Tab, waits: boolean): void {
    for (const [key, question] of [...this.questions]) {
      if (waits || question.waiting.some((waiter) => waiter.tab !== undefined && this.deps.same(waiter.tab, tab))) this.follow(key, question, tab)
    }
  }

  /**
   * The system's proxy moved: the questions of the last one end with it. The answers stay, each for its own proxy, but for those of
   * proxies reached over TLS: whoever names the next proxy may name the same host in the clear.
   */
  proxyMoved (): void {
    this.turnedAway.clear()
    for (const [key, held] of [...this.held]) if (held.server.transport === 'https') this.held.delete(key)
    for (const [key, question] of [...this.questions]) {
      question.withdraw()
      this.end(key, question, UNANSWERED)
    }
    if (this.unanswered.size === 0) return
    this.unanswered.clear()
    this.deps.changed()
  }

  private handOver (held: Held, node: boolean): ProxyAnswer {
    if (!node) held.used = true
    return { username: held.username, password: held.password, revision: held.revision, ...(held.taken ? { taken: true as const } : {}) }
  }

  private note (address: string): void {
    if (this.unanswered.has(address) || this.unanswered.size >= MAX_UNANSWERED) return
    this.unanswered.add(address)
    this.deps.log("the system's proxy asks for a sign-in")
    this.deps.changed()
  }

  /** The question goes to `tab` when the person sees that one and not the tab the sheet is over. */
  private follow (key: string, question: Question<Tab>, tab: Tab): void {
    if (question.tried || this.deps.inFront(question.tab) || !this.deps.inFront(tab)) return
    question.withdraw()
    this.raise(key, question, tab)
  }

  private raise (key: string, question: Question<Tab>, tab: Tab): void {
    question.tab = tab
    question.moves += 1
    let current = true
    const withdraw = this.deps.raise(tab, question.server, question.first, question.username, (answer) => {
      if (!current) return
      current = false
      this.answered(key, question, answer)
    })
    // One that ended at once has gone on to another tab, whose sheet is the one to take away now.
    if (current) question.withdraw = () => { current = false; withdraw() }
  }

  private answered (key: string, question: Question<Tab>, answer: Credentials | null | undefined): void {
    if (answer === undefined) {
      const next = question.moves < MAX_MOVES ? this.deps.waitingTab(question.tab, question.waiting.flatMap(({ tab }) => tab ?? [])) : undefined
      if (next === undefined) this.end(key, question, UNANSWERED)
      else this.raise(key, question, next)
      return
    }
    if (answer === null) {
      this.deps.log("the sign-in to the system's proxy was turned away")
      this.turnedAway.add(addressOf(question.server))
      this.end(key, question, UNANSWERED)
      return
    }
    this.turnedAway.delete(addressOf(question.server))
    this.deps.log("a sign-in to the system's proxy was given")
    const moved = new AbortController()
    question.withdraw = () => { moved.abort() }
    const word = question.url === undefined ? undefined : this.deps.attempt?.(question.server, answer, question.url, moved.signal)
    if (word === undefined) {
      this.give(key, question, answer, false)
      return
    }
    question.tried = true
    void word.then((said) => { this.judged(key, question, answer, said) }) // orivon:floating-ok -- an attempt never rejects
  }

  /** The proxy has said what it makes of `answer`, or nothing in the time it had. */
  private judged (key: string, question: Question<Tab>, answer: Credentials, word: ProxyWord): void {
    // The system's proxy moved meanwhile, and the question ended with it.
    if (this.questions.get(key) !== question) return
    question.tried = false
    if (word !== 'refused') {
      this.give(key, question, answer, word === 'taken')
      return
    }
    this.deps.log("the system's proxy refused the sign-in")
    question.first = false
    question.username = answer.username
    question.moves = 0
    const tab = this.deps.waitingTab(undefined, question.waiting.flatMap((waiter) => waiter.tab ?? []))
    if (tab === undefined) this.end(key, question, UNANSWERED)
    else this.raise(key, question, tab)
  }

  /** Everybody who waits is given `answer`, and it is kept for whoever meets the same proxy next. */
  private give (key: string, question: Question<Tab>, answer: Credentials, taken: boolean): void {
    this.revision += 1
    const held: Held = { server: question.server, username: answer.username, password: answer.password, revision: this.revision, taken, used: false }
    if (held.server.transport !== 'unknown') this.held.set(key, held)
    this.questions.delete(key)
    for (const { node, resolve } of question.waiting) resolve(this.handOver(held, node))
    if (this.unanswered.delete(addressOf(question.server))) this.deps.changed()
    this.deps.renewed()
    this.deps.given()
  }

  private end (key: string, question: Question<Tab>, answer: ProxyAnswer): void {
    this.questions.delete(key)
    for (const { resolve } of question.waiting) resolve(answer)
  }
}
