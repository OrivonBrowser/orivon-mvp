// Keeps the account signer's utility process (../../protocols/account-signer/entry.ts) running while something needs it:
// forks it on the first request, restarts it on a backoff after a crash, and ends it after ten minutes with nothing
// pending, which is what locks it. Every request has a timer of its own, because a message to a utility process can be lost
// with no error, and a log line here names a request by its number and kind and never by anything it carried.
import { isFromSigner } from '../../protocols/account-signer/protocol.js'
import type { FromSigner, SignerJob, SignerReply } from '../../protocols/account-signer/protocol.js'
import { ProcessSupervisor } from '../verifier/process-supervisor.js'
import type { ProcessDeps, ProcessEvents } from '../verifier/process-supervisor.js'

/** Nothing pending for this long and the process locks and exits; the next request forks a fresh one. */
export const IDLE_LOCK_MS = 600_000
/** One answer, once the process is up. A unlock derives a seed, the slowest thing it does. */
export const REPLY_DEADLINE_MS = 20_000
/** A freshly forked process gets this much more before its silence counts, until it reports ready. */
const BOOT_ALLOWANCE_MS = 10_000

/** What a caller learns: the signer's reply, or that no signer could answer (it was down, timed out or was refused its seal). */
export type SignerOutcome = SignerReply | { readonly ok: false, readonly reason: 'unavailable' }

export type SignerDeps = ProcessDeps<Record<string, never>, ProcessEvents>

interface Waiting {
  readonly resolve: (outcome: SignerOutcome) => void
}

export class SignerSupervisor extends ProcessSupervisor<Record<string, never>, FromSigner> {
  private readonly pending = new Map<number, Waiting>()
  private readonly startListeners: Set<() => void>
  private readonly goneListeners = new Set<() => void>()
  private nextId = 0
  private idleToken = 0
  private ready = false

  constructor (deps: SignerDeps) {
    const startListeners = new Set<() => void>()
    super({ ...deps, events: { ...deps.events, starting: () => { deps.events.starting?.(); for (const listener of [...startListeners]) listener() } } }, { noun: 'account signer', log: '[account-signer]', quietDrops: true })
    this.startListeners = startListeners
  }

  /** Called each time a process is forked, the first time and after every restart. Whatever the caller believed the previous process held is gone with it. */
  onStarting (listener: () => void): () => void {
    this.startListeners.add(listener)
    return () => { this.startListeners.delete(listener) }
  }

  /** Called each time the process is gone: it exited, was put to sleep or was ended. Every seed it held went with it. */
  onGone (listener: () => void): () => void {
    this.goneListeners.add(listener)
    return () => { this.goneListeners.delete(listener) }
  }

  protected accepts (message: unknown): message is FromSigner {
    return isFromSigner(message)
  }

  protected receive (message: FromSigner): void {
    if (message.type === 'ready') {
      this.ready = true
      // A signer that could not remove its ways to a network is not given a seed.
      if (!message.sealed) this.fail('the account signer started without its seal', false)
      return
    }
    const waiting = this.pending.get(message.id)
    if (waiting === undefined) return
    this.pending.delete(message.id)
    this.armIdle()
    waiting.resolve(message.ok ? { ok: true, result: message.result } : { ok: false, reason: message.reason, ...(message.detail === undefined ? {} : { detail: message.detail }) })
  }

  protected override abandon (_reason: string): void {
    this.ready = false
    for (const listener of [...this.goneListeners]) listener()
    for (const [id, waiting] of this.pending) {
      this.pending.delete(id)
      waiting.resolve({ ok: false, reason: 'unavailable' })
    }
  }

  /** Derives the seed of `entropyHex` inside the process under `accountId`. */
  async unlock (accountId: string, entropyHex: string): Promise<SignerOutcome> {
    return await this.ask((id) => ({ type: 'unlock', id, accountId, entropyHex }), 'unlock')
  }

  async request (accountId: string, job: SignerJob): Promise<SignerOutcome> {
    return await this.ask((id) => ({ type: 'request', id, accountId, job }), job.kind)
  }

  /** Locks the process and lets it go, now. */
  lockNow (): void {
    this.send({ type: 'lock' })
    this.idle()
  }

  override stop (): void {
    this.send({ type: 'lock' })
    super.stop()
  }

  private async ask (build: (id: number) => unknown, kind: string): Promise<SignerOutcome> {
    if (this.isLeaving) await this.whenGone()
    try {
      this.start()
    } catch (error) {
      console.error(`[account-signer] the process could not be started: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, reason: 'unavailable' }
    }
    if (this.child === undefined) return { ok: false, reason: 'unavailable' }
    await this.starting
    const id = this.nextId
    this.nextId += 1
    return await new Promise<SignerOutcome>((resolve) => {
      const waiting: Waiting = { resolve }
      this.idleToken += 1
      this.pending.set(id, waiting)
      if (!this.send(build(id))) {
        this.pending.delete(id)
        resolve({ ok: false, reason: 'unavailable' })
        return
      }
      this.setTimer(() => {
        if (this.pending.get(id) !== waiting) return
        this.fail(`the account signer stopped answering request ${String(id)} (${kind})`, true)
      }, REPLY_DEADLINE_MS + (this.ready ? 0 : BOOT_ALLOWANCE_MS))
    })
  }

  private armIdle (): void {
    this.idleToken += 1
    const token = this.idleToken
    this.setTimer(() => {
      if (token !== this.idleToken || this.pending.size > 0) return
      this.lockNow()
    }, IDLE_LOCK_MS)
  }
}
