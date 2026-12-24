// How many descriptors this process may hold open, as the system says it.
import { readFileSync } from 'node:fs'

/** Windows has no such limit to read: the C runtime under the file calls opens this many at most. */
const WINDOWS_DESCRIPTORS = 8192

/** macOS refuses one process more than this many (`kern.maxfilesperproc`), whatever higher soft limit it reports. */
const DARWIN_DESCRIPTORS = 10_240

export interface DescriptorLimitSource {
  readonly platform: NodeJS.Platform
  readonly procLimits: () => string
  /** `process.report`'s `userLimits.open_files.soft`: a number, or a word such as 'unlimited'. */
  readonly reportedSoftLimit: () => unknown
}

const SYSTEM: DescriptorLimitSource = {
  platform: process.platform,
  procLimits: () => readFileSync('/proc/self/limits', 'utf8'),
  reportedSoftLimit: () => {
    // A report looks up the peers of open sockets and copies the environment unless told not to; neither is wanted.
    const report = process.report as typeof process.report & { excludeNetwork?: boolean, excludeEnv?: boolean }
    const before = { excludeNetwork: report.excludeNetwork, excludeEnv: report.excludeEnv }
    report.excludeNetwork = true
    report.excludeEnv = true
    try {
      const { userLimits } = report.getReport() as { userLimits?: { open_files?: { soft?: unknown } } }
      return userLimits?.open_files?.soft
    } finally {
      Object.assign(report, before)
    }
  }
}

/** The soft limit, which is the one that refuses an open; `undefined` when it cannot be read. */
export function readDescriptorLimit (source: DescriptorLimitSource = SYSTEM): number | undefined {
  if (source.platform === 'win32') return WINDOWS_DESCRIPTORS
  try {
    const value = source.platform === 'linux'
      ? Number(/^Max open files\s+(\d+)\s/m.exec(source.procLimits())?.[1])
      : source.reportedSoftLimit()
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return undefined
    return source.platform === 'darwin' ? Math.min(value, DARWIN_DESCRIPTORS) : value
  } catch {
    return undefined
  }
}
