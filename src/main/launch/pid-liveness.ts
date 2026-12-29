// Whether a marker naming a pid still names a live process, or one the OS
// has since reused for something else -- most likely right after a crash
// and a reboot, exactly when a marker like this is left behind unread.
import { readFileSync } from 'node:fs'
import { uptime } from 'node:os'

/** A few seconds' slack for the clock/uptime read at write time and at
 * check time landing a second or two apart, on either side of a rounding. */
const BOOT_SLOP_MS = 5000

/** This machine's boot time, rounded to the second: cheap, and the same
 * answer from any process on it, so two markers written by two different
 * processes in the same boot agree without coordinating. */
export function bootTimeMs (now = Date.now(), uptimeSec = uptime()): number {
  return Math.round((now - uptimeSec * 1000) / 1000) * 1000
}

/** The name the kernel gives this boot, which no clock moves. Linux has one; undefined elsewhere. */
export function machineBootId (): string | undefined {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

export interface PidRecord {
  readonly pid: number
  /** Absent for a marker written before this existed -- see isPidRecordAlive. */
  readonly bootTime?: number
  readonly bootId?: string
}

/** What a marker's text records, or null when it names no process. Throws on text that is not JSON. */
export function pidRecordFrom (text: string): PidRecord | null {
  const marker = JSON.parse(text) as { pid?: unknown, bootTime?: unknown, bootId?: unknown } | null
  if (typeof marker?.pid !== 'number') return null
  return {
    pid: marker.pid,
    ...(typeof marker.bootTime === 'number' ? { bootTime: marker.bootTime } : {}),
    ...(typeof marker.bootId === 'string' ? { bootId: marker.bootId } : {})
  }
}

/** What a marker records about `pid`, written by the process itself or for it. */
export function pidRecordFor (pid: number, now = Date.now(), uptimeSec = uptime(), bootId = machineBootId()): PidRecord {
  return { pid, bootTime: bootTimeMs(now, uptimeSec), ...(bootId === undefined ? {} : { bootId }) }
}

/** Whether the process a marker recorded is still that process. After a reboot its pid is gone whatever `probe`
 * says -- the OS is free to reuse a pid the moment its process exits, and a crash followed by a reboot is exactly
 * the scenario that leaves a marker unread. A reboot is told by the boot id where both sides have one; else by a
 * recorded boot time that differs from the current one by more than BOOT_SLOP_MS, which setting the clock also
 * does. A marker with neither keeps the plain pid probe alone. */
export function isPidRecordAlive (record: PidRecord, probe: (pid: number) => boolean, now = Date.now(), uptimeSec = uptime(), bootId = machineBootId()): boolean {
  if (record.bootId !== undefined && bootId !== undefined) return record.bootId === bootId && probe(record.pid)
  if (record.bootTime !== undefined && Math.abs(bootTimeMs(now, uptimeSec) - record.bootTime) > BOOT_SLOP_MS) return false
  return probe(record.pid)
}

/** The plain `process.kill(pid, 0)` probe both callers default to. */
export function processIsAlive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists and is not ours to signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
