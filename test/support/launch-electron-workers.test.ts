// `launchElectron` starts the service-worker watcher (resume-workers.mjs) for a launch that asks for it with `resumeWorkers`, and for
// no other: a launch that does not ask has no second client of the browser. `electron.launch` is mocked, so nothing here opens
// Electron or a window, so each launch says it may run on a desktop (the refusal of a visible window is not what is tried here); the
// fake app's `context()` throws, which stops the launch right after the point where the watcher would start. The fake has the
// methods of Playwright's ElectronApplication that the launch reaches before that point (`process`, `once`, `close`).
import { spawn } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'

const { mockElectronLaunch, mockWatchWorkersOf } = vi.hoisted(() => ({ mockElectronLaunch: vi.fn(), mockWatchWorkersOf: vi.fn(async () => {}) }))
vi.mock('playwright', () => ({ _electron: { launch: mockElectronLaunch } }))
vi.mock('./resume-workers.mjs', () => ({ watchWorkersOf: mockWatchWorkersOf, stopWatchingWorkersOf: async () => {}, workerWatchNotes: () => [] }))

import { closeElectron, launchElectron } from './launch-electron.mjs'

const STOPPED_AFTER_THE_WATCHER = 'injected: stop after the point where the watcher starts'
const NO_WINDOW_OPENS = { ORIVON_ALLOW_VISIBLE_WINDOW: '1' }

/** Launches with `options` against a fake app wrapping a plain node process, and tears the launch down. */
async function launchWith (options: { resumeWorkers?: boolean }): Promise<void> {
  mockWatchWorkersOf.mockClear()
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const app = { process: () => child, once: () => {}, close: async () => { child.kill() }, context: () => { throw new Error(STOPPED_AFTER_THE_WATCHER) } }
  mockElectronLaunch.mockClear()
  mockElectronLaunch.mockResolvedValueOnce(app)
  try {
    await expect(launchElectron({ ...options, env: NO_WINDOW_OPENS })).rejects.toThrow(STOPPED_AFTER_THE_WATCHER)
    expect(mockElectronLaunch).toHaveBeenCalledTimes(1)
  } finally {
    await closeElectron(app)
  }
}

describe('the resumeWorkers option', () => {
  it('starts no watcher for a launch that does not ask', async () => {
    await launchWith({})
    expect(mockWatchWorkersOf).not.toHaveBeenCalled()
  })

  it('starts no watcher for a launch that asks for none', async () => {
    await launchWith({ resumeWorkers: false })
    expect(mockWatchWorkersOf).not.toHaveBeenCalled()
  })

  it('starts the watcher of the launch on its profile for a launch that asks', async () => {
    await launchWith({ resumeWorkers: true })
    expect(mockWatchWorkersOf).toHaveBeenCalledTimes(1)
    const [app, profile] = mockWatchWorkersOf.mock.calls[0] as unknown as [object, string]
    expect(app).toHaveProperty('context')
    expect(profile).toMatch(/orivon-test-/)
  })
})
