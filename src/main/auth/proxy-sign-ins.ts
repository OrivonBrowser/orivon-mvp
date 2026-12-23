// The person's answers to proxies that ask for a sign-in, kept in memory for this run, and the questions that get them. An answer is
// given for the very proxy it was typed for and nothing else: the same transport, host, port, kind of sign-in and realm. One question is
// open for a proxy at a time, over a tab that waits for it, and whoever meets the same proxy meanwhile waits for its answer. Pure: the
// sheet and the tabs come in.

import type { Credentials } from './auth-queue.js'

/** A proxy as its own challenge names it. `transport` is how it is reached: an answer given over TLS is never sent to it in the clear. */
export interface ProxyServer {
  readonly transport: 'http' | 'https'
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
  /** The tab a `page` request is made for. */
  readonly tab?: Tab
  /** The request is the page the person opened or loaded again, so a proxy they turned away asks again. */
  readonly opened?: boolean
  /** The number of the answer the proxy just refused. */
  readonly tried?: number
  /** Only an answer already given is wanted. */
  readonly knownOnly?: boolean
}

/** `stands`: the answer given is good, and the proxy refuses that one connection. */
export type ProxyAnswer = Credentials & { readonly revision: number } | { readonly none: 'unanswered' | 'stands' }

export interface ProxySignInDeps<Tab> {
  /** A tab that waits for something Orivon asks the network for, the one in front first, `besides` left out; undefined when none does. */
  readonly waitingTab: (besides?: Tab) => Tab | undefined
  /** Whether the person sees this tab. */
  readonly inFront: (tab: Tab) => boolean
  /**
   * Shows the sign-in sheet over `tab`, and calls `done` once: with the answer, with null when the person turned it away, or with
   * undefined when the sheet went for another reason. A question after a refused answer is not the `first`, and names the `username`
   * it had. Returns what takes the sheet away.
   */
  readonly raise: (tab: Tab, server: ProxyServer, first: boolean, username: string, done: (answer: Credentials | null | undefined) => void) => () => void
  /** Whether a proxy asks Orivon's own requests for a sign-in nobody gave (`asks`) may have changed. */
  readonly changed: () => void
  /** The person answered: what failed for want of it is worth trying again. */
  readonly given: () => void
  /** A line for the log, which names no proxy. */
  readonly log: (line: string) => void
}

interface Held extends Credentials {
  readonly revision: number
  /** Chromium was handed it. It asks again when a proxy refuses it, so a node's refusal then says nothing of the password. */
  used: boolean
}

interface Question<Tab> {
  readonly server: ProxyServer
  readonly first: boolean
  readonly username: string
  tab: Tab
  /** How many tabs it has been over: a sheet no tab can show is given up on. */
  moves: number
  withdraw: () => void
  readonly waiting: Array<{ readonly node: boolean, readonly resolve: (answer: ProxyAnswer) => void }>
}

const UNANSWERED: ProxyAnswer = { none: 'unanswered' }
const MAX_MOVES = 5
const keyOf = ({ transport, host, port, kind, realm }: ProxyServer): string => JSON.stringify([transport, host.toLowerCase(), port, kind.toLowerCase(), realm])

export class ProxySignIns<Tab> {
  private readonly held = new Map<string, Held>()
  private readonly questions = new Map<string, Question<Tab>>()
  /** Proxies the person turned away since they last opened a page. */
  private readonly turnedAway = new Set<string>()
  /** Proxies a request of Orivon's own, or a node's connection, met and has no answer for. */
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
    if (held?.used === true && node) return { none: 'stands' }
    if (ask.knownOnly === true) return UNANSWERED
    // Refused, so it is never sent again: a password tried over and over locks an account.
    this.held.delete(key)
    if (ask.from !== 'page') this.note(key)
    if (ask.opened === true) this.turnedAway.delete(key)
    const open = this.questions.get(key)
    if (open === undefined) {
      const tab = this.turnedAway.has(key) ? undefined : ask.tab ?? this.deps.waitingTab()
      if (tab === undefined) return UNANSWERED
      const question: Question<Tab> = { server: ask.server, first: ask.tried === undefined, username: held?.username ?? '', tab, moves: 0, withdraw: () => {}, waiting: [] }
      this.questions.set(key, question)
      this.raise(key, question, tab)
    } else if (ask.tab !== undefined) this.follow(key, open, ask.tab)
    // A sheet no tab could show has ended its question by now.
    const question = this.questions.get(key)
    return question === undefined ? UNANSWERED : await new Promise<ProxyAnswer>((resolve) => { question.waiting.push({ node, resolve }) })
  }

  /** The person opened a page, or loaded one again: a proxy they turned away may ask once more, over the page they look at. Whether one still waits for its answer. */
  pageOpened (): boolean {
    this.turnedAway.clear()
    const tab = this.questions.size === 0 ? undefined : this.deps.waitingTab()
    if (tab !== undefined) for (const [key, question] of [...this.questions]) this.follow(key, question, tab)
    return this.asks()
  }

  /** A tab shows a page that waits for nothing: the question over it goes to another that waits, or ends. */
  tabLeft (is: (tab: Tab) => boolean): void {
    for (const [key, question] of [...this.questions]) {
      if (!is(question.tab)) continue
      question.withdraw()
      this.answered(key, question, undefined)
    }
  }

  /** The system's proxy moved: the questions of the last one end with it. The answers stay, each for its own proxy. */
  proxyMoved (): void {
    this.turnedAway.clear()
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
    return { username: held.username, password: held.password, revision: held.revision }
  }

  private note (key: string): void {
    if (this.unanswered.has(key)) return
    this.unanswered.add(key)
    this.deps.log("the system's proxy asks for a sign-in")
    this.deps.changed()
  }

  /** The question goes to `tab` when the person sees that one and not the tab the sheet is over. */
  private follow (key: string, question: Question<Tab>, tab: Tab): void {
    if (this.deps.inFront(question.tab) || !this.deps.inFront(tab)) return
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
    question.withdraw = () => { current = false; withdraw() }
  }

  private answered (key: string, question: Question<Tab>, answer: Credentials | null | undefined): void {
    if (answer === undefined) {
      const next = question.moves < MAX_MOVES ? this.deps.waitingTab(question.tab) : undefined
      if (next === undefined) this.end(key, question, UNANSWERED)
      else this.raise(key, question, next)
      return
    }
    if (answer === null) {
      this.deps.log("the sign-in to the system's proxy was turned away")
      this.turnedAway.add(key)
      this.end(key, question, UNANSWERED)
      return
    }
    this.revision += 1
    const held: Held = { username: answer.username, password: answer.password, revision: this.revision, used: false }
    this.held.set(key, held)
    this.turnedAway.delete(key)
    this.deps.log("a sign-in to the system's proxy was given")
    this.questions.delete(key)
    for (const { node, resolve } of question.waiting) resolve(this.handOver(held, node))
    if (this.unanswered.delete(key)) this.deps.changed()
    this.deps.given()
  }

  private end (key: string, question: Question<Tab>, answer: ProxyAnswer): void {
    this.questions.delete(key)
    for (const { resolve } of question.waiting) resolve(answer)
  }
}
