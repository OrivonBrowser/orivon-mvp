// Keeps the decoder host's utility process (entry.ts) running when something needs it, restarts it with backoff
// after it dies, and puts it to sleep once nothing has asked for it for a while.

import { ProcessSupervisor } from '../../verifier/process-supervisor.js'
import type { ProcessDeps, ProcessEvents } from '../../verifier/process-supervisor.js'
import { DECODE_DEADLINE_MS, isFromDecoderHost } from './protocol.js'
import type { DecodeAnswer, DecodeRequest, FromDecoderHost } from './protocol.js'

/** Idle this long and the process exits; the next decode forks a fresh one. */
export const IDLE_AFTER_MS = 120_000
/** The host answers a stuck decode itself at the deadline; one that stays silent this much longer is dead. */
const SILENCE_MS = 2_000
/** A freshly forked process gets this much more before its silence counts, until it reports ready. */
const BOOT_ALLOWANCE_MS = 5_000

/** What a caller learns: the facts, a refusal of the host, or that no host could answer. */
export type HostOutcome = DecodeAnswer | { readonly ok: false, readonly reason: 'unavailable' }

export type DecoderHostDeps = ProcessDeps<Record<string, never>, ProcessEvents>

export class DecoderHostSupervisor extends ProcessSupervisor<Record<string, never>, FromDecoderHost> {
  private readonly pending = new Map<number, { resolve: (outcome: HostOutcome) => void, silence: unknown }>()
  private nextId = 0
  private idleToken = 0
  private ready = false

  constructor (deps: DecoderHostDeps) {
    super(deps, { noun: 'decoder host', log: '[decoder-host]' })
  }

  protected accepts (message: unknown): message is FromDecoderHost {
    return isFromDecoderHost(message)
  }

  protected receive (message: FromDecoderHost): void {
    if (message.type === 'ready') { this.ready = true; return }
    if (message.type !== 'result') return
    const waiting = this.pending.get(message.id)
    if (waiting === undefined) return
    this.pending.delete(message.id)
    this.armIdle()
    waiting.resolve(message.ok ? { ok: true, lines: message.lines } : { ok: false, reason: message.reason })
  }

  protected override abandon (_reason: string): void {
    this.ready = false
    for (const [id, waiting] of this.pending) {
      this.pending.delete(id)
      waiting.resolve({ ok: false, reason: 'unavailable' })
    }
  }

  override start (): void {
    super.start()
    this.armIdle()
  }

  /** Runs one decode in the host, forking it first when it is not running. */
  async request (job: Omit<DecodeRequest, 'type' | 'id'>): Promise<HostOutcome> {
    if (this.isLeaving) await this.whenGone()
    this.start()
    if (this.child === undefined) return { ok: false, reason: 'unavailable' }
    await this.starting
    const id = this.nextId
    this.nextId += 1
    return await new Promise<HostOutcome>((resolve) => {
      const silence = {}
      this.pending.set(id, { resolve, silence })
      if (!this.send({ ...job, type: 'decode', id })) {
        this.pending.delete(id)
        resolve({ ok: false, reason: 'unavailable' })
        return
      }
      this.setTimer(() => {
        if (this.pending.get(id)?.silence !== silence) return
        // The host answers a decode that runs long by itself; silence past that means the process is wedged.
        this.fail('the decoder host stopped answering', true)
      }, DECODE_DEADLINE_MS + SILENCE_MS + (this.ready ? 0 : BOOT_ALLOWANCE_MS))
    })
  }

  private armIdle (): void {
    this.idleToken += 1
    const token = this.idleToken
    this.setTimer(() => {
      if (token === this.idleToken && this.pending.size === 0) this.idle()
    }, IDLE_AFTER_MS)
  }
}
