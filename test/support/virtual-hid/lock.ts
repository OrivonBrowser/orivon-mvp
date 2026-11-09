// A lock on this machine for the runs that put virtual HID devices on it. Chromium lists every hidraw device the machine has, whoever
// made it, so two runs at once each find the other's devices in their strips and lists.
import { spawn } from 'node:child_process'
import type { Socket } from 'node:net'

export interface MachineLock {
  /** Lets the lock go. Safe to call twice. */
  readonly release: () => void
}

/**
 * Takes an exclusive lock on the file at `path`, waiting up to `waitS` seconds, and rejects with the reason when it cannot.
 * `flock(1)` runs a shell that says it holds the lock and then reads its stdin, so the lock is held until that pipe closes:
 * `release()` closes it, and so does the end of this process however it ends, and the kernel drops the lock with the shell.
 * Nothing is left behind to time out or to clean up. `onWait` is called once if the lock is not free at once.
 */
export async function acquireMachineLock (path: string, waitS: number, onWait?: () => void): Promise<MachineLock> {
  const holder = spawn('flock', ['-x', '-w', String(waitS), path, 'sh', '-c', 'echo held; read _'], { stdio: ['pipe', 'pipe', 'pipe'] })
  holder.stdin.on('error', () => {})
  return await new Promise<MachineLock>((resolve, reject) => {
    let said = ''
    let complaint = ''
    let held = false
    const waiting = onWait === undefined ? undefined : setTimeout(onWait, 1000)
    holder.stdout.on('data', (chunk: Buffer) => {
      said += chunk.toString()
      if (held || !said.includes('held')) return
      held = true
      clearTimeout(waiting)
      // Once it holds the lock the holder must not keep this process alive: this process ending is what lets it go.
      holder.unref()
      for (const pipe of [holder.stdin, holder.stdout, holder.stderr]) (pipe as Socket).unref()
      resolve({ release: () => { holder.stdin.end() } })
    })
    holder.stderr.on('data', (chunk: Buffer) => { complaint += chunk.toString() })
    holder.on('error', (error) => {
      clearTimeout(waiting)
      reject(new Error(`the virtual HID lock ${path} cannot be taken: ${(error as NodeJS.ErrnoException).code === 'ENOENT' ? 'flock is not installed' : error.message}`))
    })
    holder.on('exit', (code) => {
      clearTimeout(waiting)
      if (!held) reject(new Error(`the virtual HID lock ${path} was not free within ${String(waitS)} s (flock exited ${String(code)}${complaint === '' ? '' : `: ${complaint.trim()}`}); another run is using virtual devices`))
    })
  })
}
