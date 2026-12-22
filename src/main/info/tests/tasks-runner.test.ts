import { describe, expect, it, vi } from 'vitest'
import { listTasks } from '../tasks-runner.js'
import type { TasksEnv } from '../tasks-runner.js'

const HOST_ADDRESS = 'https://ens.integration.invalid/host.html'

const fake = vi.hoisted(() => ({
  contents: [] as unknown[],
  hosts: new Set<unknown>()
}))

vi.mock('electron', () => ({
  app: {
    getAppMetrics: () => [21, 22].map((pid) => ({ pid, type: 'Tab', cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 90_000 } }))
  },
  webContents: { getAllWebContents: () => fake.contents }
}))
vi.mock('../../integration-host/host-view.js', () => ({ isIntegrationHost: (contents: unknown) => fake.hosts.has(contents) }))
vi.mock('../../diagnostics/process-memory.js', async (original) => ({
  ...await original<typeof import('../../diagnostics/process-memory.js')>(),
  memoryOf: async () => new Map([[21, 12_000], [22, 15_000]])
}))

const contentsAt = (pid: number, url: string): unknown => ({ isDestroyed: () => false, isCrashed: () => false, getOSProcessId: () => pid, getURL: () => url })
const env: TasksEnv = { windows: { all: () => [], findTab: () => undefined, findOwner: () => undefined }, extensionName: () => undefined }

describe('the task manager\'s reading', () => {
  it('shows an integration\'s hidden host as Integrations, never its internal address, with its own memory', async () => {
    const host = contentsAt(21, HOST_ADDRESS)
    fake.contents = [host]
    fake.hosts.add(host)
    const reply = await listTasks(env)
    expect(reply.rows[0]).toMatchObject({ name: 'Integrations', kind: 'integration', memoryKb: 12_000, endable: false })
    expect(JSON.stringify(reply)).not.toContain('invalid')
  })

  it('totals the figures it shows and says what they are', async () => {
    fake.contents = []
    const reply = await listTasks(env)
    expect(reply.rows.map((row) => row.memoryKb)).toEqual([12_000, 15_000])
    expect(reply.totals.memoryKb).toBe(27_000)
    expect(reply.memoryNote).toMatch(/^Memory /)
  })
})
