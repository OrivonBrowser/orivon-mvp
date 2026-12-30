import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { partitionHash } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { TunnelKind } from '../../route/route-state.js'
import { followRecordedTunnels } from '../../route/tunnel-keys.js'
import { embedPartitionFor } from '../embed-guard.js'

const cleared = vi.hoisted((): string[] => [])
const pages = vi.hoisted((): Array<{ session: unknown, close: () => void }> => [])
const sessions = vi.hoisted(() => new Map<string, unknown>())
vi.mock('electron', () => ({
  webContents: { getAllWebContents: () => pages },
  session: {
    fromPartition: (name: string) => {
      if (!sessions.has(name)) {
        sessions.set(name, {
          closeAllConnections: async () => { cleared.push(`closed ${name}`) },
          clearStorageData: async () => { cleared.push(`storage ${name}`) },
          clearData: async () => { cleared.push(`data ${name}`) }
        })
      }
      return sessions.get(name)
    }
  }
}))
const { clearShownPages, noteShownPartition, shownPagePartitions } = await import('../embed-partitions.js')

const APP = 'https://app.example'
const OTHER = 'https://other.example'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'orivon-shown-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const make = (partition: string): void => { mkdirSync(join(root, 'Partitions', partition.replace(/^persist:/, '')), { recursive: true }) }

describe('the sessions of shown pages that exist', () => {
  it('are none before any partition folder exists', () => {
    expect(shownPagePartitions(root)).toEqual([])
  })

  it('name every one made, on each way out, and no other session', () => {
    for (const partition of [embedPartitionFor(APP), embedPartitionFor(APP, 'nym'), embedPartitionFor(OTHER, 'socks5'), 'persist:app-0123', 'persist:route-nym']) make(partition)
    expect(shownPagePartitions(root).sort()).toEqual([embedPartitionFor(APP), embedPartitionFor(APP, 'nym'), embedPartitionFor(OTHER, 'socks5')].sort())
  })

  it('reach the pages shown through a tunnel integration, a removed one among them, and those an earlier build kept under other names', () => {
    const installed: TunnelKind = 't-0123456789abcdef'
    followRecordedTunnels(() => [installed])
    try {
      const earlier = `persist:e-nym-${partitionHash(APP)}`
      for (const partition of [embedPartitionFor(APP, installed), embedPartitionFor(OTHER, installed), earlier]) make(partition)
      expect(shownPagePartitions(root, [APP]).sort()).toEqual([embedPartitionFor(APP, installed), earlier].sort())
    } finally {
      followRecordedTunnels(() => [])
    }
  })

  it('are narrowed to the named apps', () => {
    for (const partition of [embedPartitionFor(APP), embedPartitionFor(APP, 'nym'), embedPartitionFor(OTHER)]) make(partition)
    expect(shownPagePartitions(root, [APP]).sort()).toEqual([embedPartitionFor(APP), embedPartitionFor(APP, 'nym')].sort())
    expect(shownPagePartitions(root, [])).toEqual([])
  })
})

describe('what an integration showed', () => {
  const integration = integrationPrincipal(APP, 'tunnel') as string
  const shown = embedPartitionFor(integration)

  it('is kept in memory alone, and is found beside what is on the disk', () => {
    expect(shown.startsWith('persist:')).toBe(false)
    expect(embedPartitionFor(integration, 't-0123456789abcdef').startsWith('persist:')).toBe(false)
    noteShownPartition(shown)
    make(embedPartitionFor(APP))
    noteShownPartition(embedPartitionFor(APP))
    expect(shownPagePartitions(root)).toEqual([embedPartitionFor(APP), shown])
    expect(shownPagePartitions(root, [APP])).toEqual([embedPartitionFor(APP)])
  })

  it('is ended and then emptied when the integration goes, with none of its site\'s or another\'s', async () => {
    noteShownPartition(shown)
    make(embedPartitionFor(APP))
    const { session } = await import('electron')
    pages.push({ session: session.fromPartition(shown), close: () => { cleared.push('page closed') } }, { session: session.fromPartition(embedPartitionFor(APP)), close: () => { cleared.push('another page closed') } })
    await clearShownPages(root, integration)
    expect(cleared).toEqual(['page closed', `closed ${shown}`, `storage ${shown}`, `data ${shown}`])
  })
})
