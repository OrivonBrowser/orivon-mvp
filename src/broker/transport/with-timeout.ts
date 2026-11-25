// The bound every request on a control channel carries (../../contracts/ipc.ts's rule 2). Shared by CONTROL_CHANNEL (./ipc.ts) and the
// channel a sealed integration host's sockets are asked for on (../../main/integration-host/net-bridge.ts), so neither can forget it.
import { fail } from '../errors.js'
import { armIn } from '../../standards/call-context.js'

/**
 * Races `work` against `timeoutMs`. ../../contracts/ipc.ts's rule 2: this
 * transport fails by SILENCE, and `timeoutMs` is a required field precisely
 * so nothing on this path can forget to bound the wait. The underlying
 * broker call is not cancelled when the timer wins; it is left to settle on
 * its own and its result is discarded. What matters is that the CALLER is
 * never left waiting past its own stated budget. `abandoned` fires when the
 * timer wins, so a call that produces a resource the caller will now never
 * hear about can release it (transport/dispatch/fs.ts's `fs.userSelected`).
 * A request that says `NO_BUDGET` (../../main/channels.ts) arms no timer: what ends it is the work's own, or `pageLeft`.
 *
 * `pageLeft`, when given, is the end of the document that asked (./page-leaving.ts): when it fires the caller is answered `closed` and `abandoned`
 * fires as it does for a timer, because a page that is gone hears nothing of what the work produces. A request that already finds it fired never starts.
 */
export async function withTimeout<T> (work: (abandoned: AbortSignal) => Promise<T>, timeoutMs: number, pageLeft?: AbortSignal): Promise<T> {
  const abandoned = new AbortController()
  return await new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof armIn>
    const settle = (): void => {
      clearTimeout(timer)
      pageLeft?.removeEventListener('abort', left)
    }
    function left (): void {
      settle()
      abandoned.abort()
      reject(fail('closed', 'the page that asked has left'))
    }
    timer = armIn(timeoutMs, () => {
      settle()
      abandoned.abort()
      reject(fail('timeout', `control call exceeded its ${timeoutMs}ms budget`))
    })
    timer?.unref()
    if (pageLeft?.aborted === true) {
      left()
      return
    }
    pageLeft?.addEventListener('abort', left, { once: true })
    work(abandoned.signal).then(
      (value) => { settle(); resolve(value) },
      (error: unknown) => { settle(); reject(error) }
    )
  })
}
