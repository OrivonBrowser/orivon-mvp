// What the two EthFS specs (src/packages/ethfs/e2e/e2e-use-ethfs.test.ts on a fixture chain, e2e-ethfs-anvil.test.ts on a real node) do the same way: a site granted
// ETHFS_0_1, an upload whose one sheet is read and answered, and the wait for an upload to end.

import { createHash } from 'node:crypto'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import type { ConfirmText } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openSite, runCode } from './code-support.js'
import type { AppServer, CodeRun, CodeStep } from './code-support.js'

export const ETHFS = 'ETHFS_0_1'

/** The wallet of the published test phrase: the account that signs on its first address. */
export const WALLET_ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

export interface Where {
  readonly server: AppServer
  readonly view: Page
  readonly groups: readonly string[]
}

/** A fresh site holding `groups` of ETHFS_0_1. The caller closes `server` when the spec ends. */
export async function ethfsSite (app: ElectronApplication, chrome: Page, id: string, groups: readonly string[], code = ETHFS): Promise<Where> {
  const opened = await openSite(app, chrome, id, [{ code, groups }])
  return { server: opened.site, view: opened.view, groups }
}

export const valueOf = (run: CodeRun, at: number): any => (run.steps[at] as { value?: unknown }).value // eslint-disable-line @typescript-eslint/no-explicit-any

export const sha256 = (hex: string): string => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex')

/** The rows of a sheet by label: the shell's and the payload's together. */
export function rowsOf (read: ConfirmText): Record<string, string> {
  return Object.fromEntries([...read.shellRows, ...read.payloadRows].map((row) => row.split(/: (.*)/s).slice(0, 2) as [string, string]))
}

/**
 * Starts the call that plans the series; the wallet draws the one sheet while the call waits. Reads the sheet, answers it, and returns what the page came to with the sheet as read:
 * on Confirm the call answers with the upload's progress, already sending; on Reject it is refused, and nothing was signed. `words` asks the run to keep the words of each refusal.
 */
export async function uploadWithSheet (app: ElectronApplication, where: Where, calls: readonly CodeStep[], answer: 'confirm' | 'reject', options: { readonly words?: boolean } = {}): Promise<{ run: CodeRun, read: ConfirmText }> {
  const pending = runCode(where.server, where.view, ETHFS, calls, { groups: where.groups, ...(options.words === true ? { words: true } : {}) })
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  if (answer === 'confirm') await pressConfirm(sheet)
  else await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  return { run: await pending, read }
}

/** Asks `uploadStatus` until the upload is no longer sending or stopping, and returns its last progress. */
export async function uploadEnded (where: Where, id: string, timeoutMs = 60_000): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let progress: any // eslint-disable-line @typescript-eslint/no-explicit-any
  const ended = await waitFor(async () => {
    const run = await runCode(where.server, where.view, ETHFS, [{ fn: 'uploadStatus', args: [id] }], { groups: where.groups })
    progress = valueOf(run, 0)
    return progress?.state !== undefined && progress.state !== 'sending' && progress.state !== 'stopping'
  }, timeoutMs)
  expect(ended, 'the upload ends').toBe(true)
  return progress
}
