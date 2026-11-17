import { describe, expect, it } from 'vitest'
import { PAYLOAD_SCHEMA, buildPackagesPayload, hasPackages, kindOfPayload } from '../disclosure.js'
import { MAX_REPORTED_PACKAGES, hasPackageData, initialPackageUse, isReportableName, noteUsed, parsePackageUse, prunePackagePeriods, syncInstalled, usedToday } from '../packages.js'

const OCT_3 = Date.UTC(2026, 9, 3, 23, 59)
const OCT_4 = Date.UTC(2026, 9, 4, 0, 1)
const NOV_1 = Date.UTC(2026, 10, 1, 8, 0)
const TOOL = 'com.example.tool'
const OTHER = 'org.example.other'

describe('which names are reported', () => {
  it('takes a package name and never one of the browser\'s own', () => {
    expect(isReportableName(TOOL)).toBe(true)
    expect(isReportableName('orivon.ipfs')).toBe(false)
    expect(isReportableName('Tool')).toBe(false)
    expect(isReportableName('a.b.c.d.e.f.g.h.i')).toBe(false)
  })
})

describe('noteUsed', () => {
  it('counts a package once for a UTC day, however often it is used', () => {
    const first = noteUsed(initialPackageUse, TOOL, OCT_3)
    expect(first['2026-10']?.[TOOL]).toEqual({ installed: true, days: [3] })
    expect(noteUsed(first, TOOL, OCT_3 + 1000)).toBe(first)
    expect(usedToday(first, TOOL, OCT_3)).toBe(true)
    expect(usedToday(first, TOOL, OCT_4)).toBe(false)
  })

  it('counts the next UTC day as another, in order, and a day is the UTC day not the local one', () => {
    const later = noteUsed(noteUsed(initialPackageUse, TOOL, OCT_4), TOOL, OCT_3)
    expect(later['2026-10']?.[TOOL]?.days).toEqual([3, 4])
  })

  it('starts a new month with no days', () => {
    const used = noteUsed(noteUsed(initialPackageUse, TOOL, OCT_4), TOOL, NOV_1)
    expect(used['2026-10']?.[TOOL]?.days).toEqual([4])
    expect(used['2026-11']?.[TOOL]?.days).toEqual([1])
  })

  it('keeps no name that is not a package name', () => {
    expect(noteUsed(initialPackageUse, 'orivon.ipfs', OCT_3)).toBe(initialPackageUse)
    expect(noteUsed(initialPackageUse, 'My Own Tool', OCT_3)).toBe(initialPackageUse)
  })

  it('refuses a new name once the month holds the most the server takes, and still counts a name it holds', () => {
    const full = Object.fromEntries(Array.from({ length: MAX_REPORTED_PACKAGES }, (_, index) => [`com.example.p${String(index)}`, { installed: true, days: [] }]))
    const use = { '2026-10': full }
    expect(noteUsed(use, TOOL, OCT_3)).toBe(use)
    expect(noteUsed(use, 'com.example.p0', OCT_3)['2026-10']?.['com.example.p0']?.days).toEqual([3])
  })
})

describe('syncInstalled', () => {
  it('lists what is installed, with no days for one never used', () => {
    const synced = syncInstalled(initialPackageUse, [OTHER, TOOL], OCT_3)
    expect(synced['2026-10']).toEqual({ [OTHER]: { installed: true, days: [] }, [TOOL]: { installed: true, days: [] } })
  })

  it('says nothing new when nothing changed', () => {
    const synced = syncInstalled(initialPackageUse, [TOOL], OCT_3)
    expect(syncInstalled(synced, [TOOL], OCT_3 + 5000)).toBe(synced)
  })

  it('keeps a package that went as not installed, with its days, for the rest of the month', () => {
    const used = noteUsed(syncInstalled(initialPackageUse, [TOOL], OCT_3), TOOL, OCT_3)
    const removed = syncInstalled(used, [], OCT_4)
    expect(removed['2026-10']?.[TOOL]).toEqual({ installed: false, days: [3] })
    // Installed again the same month: installed once more, days kept.
    expect(syncInstalled(removed, [TOOL], OCT_4)['2026-10']?.[TOOL]).toEqual({ installed: true, days: [3] })
  })

  it('does not carry a removed package into the next month, and lists the installed ones there', () => {
    const removed = syncInstalled(noteUsed(initialPackageUse, TOOL, OCT_3), [], OCT_4)
    const nextMonth = syncInstalled(removed, [OTHER], NOV_1)
    expect(nextMonth['2026-11']).toEqual({ [OTHER]: { installed: true, days: [] } })
    expect(nextMonth['2026-10']?.[TOOL]?.installed).toBe(false)
  })

  it('lists no name that is not a package name', () => {
    expect(syncInstalled(initialPackageUse, ['orivon.ipfs', 'Not A Name'], OCT_3)).toBe(initialPackageUse)
  })

  it('stops listing at the most the server takes', () => {
    const names = Array.from({ length: MAX_REPORTED_PACKAGES + 20 }, (_, index) => `com.example.p${String(index).padStart(3, '0')}`)
    expect(Object.keys(syncInstalled(initialPackageUse, names, OCT_3)['2026-10'] ?? {})).toHaveLength(MAX_REPORTED_PACKAGES)
  })
})

describe('the packages payload', () => {
  const meta = { installId: 'ab'.repeat(16), stream: 'cd'.repeat(16), version: '0.1.0', period: '2026-10' }

  it('has exactly the keys the server takes, and each package exactly installed and daysUsed', () => {
    const use = syncInstalled(noteUsed(noteUsed(initialPackageUse, TOOL, OCT_3), TOOL, OCT_4), [TOOL, OTHER], OCT_4)
    const payload = buildPackagesPayload(use, meta)
    expect(Object.keys(payload)).toEqual(['schema', 'installId', 'stream', 'version', 'period', 'packages'])
    expect(payload).toEqual({ schema: PAYLOAD_SCHEMA, ...meta, packages: { [TOOL]: { installed: true, daysUsed: 2 }, [OTHER]: { installed: true, daysUsed: 0 } } })
    for (const entry of Object.values(payload.packages)) expect(Object.keys(entry)).toEqual(['installed', 'daysUsed'])
  })

  it('reports a package that was removed as not installed, with the days it was used', () => {
    const use = syncInstalled(noteUsed(initialPackageUse, TOOL, OCT_3), [], OCT_4)
    expect(buildPackagesPayload(use, meta).packages).toEqual({ [TOOL]: { installed: false, daysUsed: 1 } })
  })

  it('names no package for a month that holds none, and says nothing then', () => {
    const payload = buildPackagesPayload(syncInstalled(initialPackageUse, [TOOL], OCT_3), { ...meta, period: '2026-09' })
    expect(payload.packages).toEqual({})
    expect(hasPackages(payload)).toBe(false)
    expect(hasPackageData(initialPackageUse, '2026-10')).toBe(false)
  })

  it('is told from the other reports by the key only it carries', () => {
    expect(kindOfPayload(buildPackagesPayload(initialPackageUse, meta))).toBe('packages')
  })
})

describe('pruning and reading back', () => {
  it('keeps the newest months', () => {
    const use = { '2026-08': {}, '2026-09': {}, '2026-10': {}, '2026-11': {} }
    expect(Object.keys(prunePackagePeriods(use, 3))).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(prunePackagePeriods(use, 4)).toBe(use)
  })

  it('reads a stored value back and drops whatever does not read', () => {
    const raw = {
      '2026-10': { [TOOL]: { installed: true, days: [4, 3, 3, 40, 0, 'x'] }, 'orivon.ipfs': { installed: true, days: [1] }, [OTHER]: { installed: 'yes', days: [] }, 'com.example.bad': { installed: true } },
      'not-a-month': { [TOOL]: { installed: true, days: [1] } }
    }
    expect(parsePackageUse(raw)).toEqual({ '2026-10': { [TOOL]: { installed: true, days: [3, 4] } } })
    expect(parsePackageUse('nope')).toEqual({})
    expect(parsePackageUse([1])).toEqual({})
  })
})
