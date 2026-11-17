// What a page-started install's tests share: a site that offers a package of two integrations, the root hash of the files it serves, a page as the
// runner takes it, a version of the package held under another origin, and the runner as the browser builds it, which takes a replaced version away.
import { expect, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunner } from '../install-runner.js'
import type { PageInstall, PageSheetAsk } from '../page-install.js'
import { ORIGIN, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'

export const PACKAGE = 'com.example.pkg'
export const STORE = 'https://store.example'
export const OTHER = 'https://holder.example'
export const NO_HASH = `sha256:${'0'.repeat(64)}`

/** A site that offers `PACKAGE`, made of a score provider and a search engine. */
export const site = (over: Record<string, unknown> = {}): { site: { manifest: Record<string, unknown>, integrations: readonly Integration[] } } =>
  ({ site: { manifest: { id: PACKAGE, name: 'Example package', ...over }, integrations: [scoreDeclaration(), searchDeclaration()] } })

/** The root hash of the files the rig serves, as a page would have been told it. */
export async function rootOf (made: Rig): Promise<string> {
  const read = await made.deps.loader.readManifest(ORIGIN)
  if (read.kind !== 'app') throw new Error('the rig serves no app')
  const staged = await made.bundles.stage(read, ORIGIN)
  if (!staged.ok) throw new Error(staged.reason)
  await staged.discard()
  return staged.tree.root
}

export type Sheet = ReturnType<typeof vi.fn<(ask: PageSheetAsk) => Promise<boolean>>>

/** A page's request as the runner takes it, whose sheet answers `answer` and remembers what it was asked. */
export function pageOf (sha256: string, over: Partial<PageInstall> = {}, answer = true): PageInstall & { readonly sheet: Sheet } {
  const sheet: Sheet = vi.fn(async () => answer)
  return { sha256, package: PACKAGE, askedBy: STORE, ...over, sheet }
}

export const askOf = (page: { readonly sheet: Sheet }): PageSheetAsk => {
  const first = page.sheet.mock.calls[0]?.[0]
  if (first === undefined) throw new Error('the sheet was not shown')
  return first
}

/** A version of the package that `askedBy` asked for (`null`: nobody did), held under another origin: its rows and the name it holds. */
export function heldVersion (made: Rig, declarations: readonly Integration[], askedBy: string | null = STORE): void {
  for (const declaration of declarations) {
    for (const key of keysOf(declaration)) expect(made.integrations.install(installedRow(declaration, key, OTHER)).ok).toBe(true)
  }
  expect(made.packageNames.keep({ origin: OTHER, name: PACKAGE, title: 'Holder', ...(askedBy === null ? {} : { askedBy, version: '1.0.0' }) }, () => true)).toBeDefined()
}

/** The runner as the browser builds it: a replaced version is taken away when the person has said yes. */
export const replacing = (made: Rig): InstallRunner => createInstallRunner({ ...made.deps, replace: async (origin) => made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== origin) })).ok })
