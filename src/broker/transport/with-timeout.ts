// The bound every request on a control channel carries (../../contracts/ipc.ts's rule 2). Shared by CONTROL_CHANNEL (./ipc.ts) and the
// channel a sealed integration host's sockets are asked for on (../../main/integration-host/net-bridge.ts), so neither can forget it.
import { fail } from '../errors.js'

/**
 * Races `work` against `timeoutMs`. ../../contracts/ipc.ts's rule 2: this
 * transport fails by SILENCE, and `timeoutMs` is a required field precisely
 * so nothing on this path can forget to bound the wait. The underlying
 * broker call is not cancelled when the timer wins; it is left to settle on
 * its own and its result is discarded. What matters is that the CALLER is
 * never left waiting past its own stated budget. `abandoned` fires when the
 * timer wins, so a call that produces a resource the caller will now never
 * hear about can release it (transport/dispatch/fs.ts's `fs.userSelected`).
 */
export async function withTimeout<T> (work: (abandoned: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const abandoned = new AbortController()
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      abandoned.abort()
      reject(fail('timeout', `control call exceeded its ${timeoutMs}ms budget`))
    }, timeoutMs)
    timer.unref()
    work(abandoned.signal).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => { clearTimeout(timer); reject(error) }
    )
  })
}
