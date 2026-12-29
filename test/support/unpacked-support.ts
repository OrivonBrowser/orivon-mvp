// What the specs of integrations loaded from a folder share: a site folder made on disk, the hash and the ids the SDK would print for it, the Unpacked view of
// orivon://settings/integrations opened and its cards read, the switch turned on in Settings > Developer as a person does it, and the files the browser keeps of the folders.
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { slugOf, unpackedOrigin } from '../../src/integrations/unpacked-origin.js'
import { listedFiles } from '../../src/main/shipped-bundle/listed-files.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { calculatorPageFilesAt } from '../apps/integrations/component-node/site.mjs'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { systemTempFolder } from './qa-helpers.js'
import { backLink, indexRow, openIntegrations } from './integrations-page-support.js'
import { waitQuestion } from './question-support.js'
import { waitFor } from './smoke-helpers.mjs'
import { openSettings } from './web3sites-kept-support.js'

type Files = Record<string, string | Uint8Array>

const sha256 = (bytes: string): string => createHash('sha256').update(bytes).digest('hex')

/** What a later version of the node's folder changes: its script alone (code, which an update moves with no question), or a declaration that asks for one more code. */
export interface NodeEdit {
  readonly script?: boolean
  readonly widen?: boolean
  /** The manifest's `id`, the package name: a second folder loaded beside the first needs its own, since only the folder that added a package may add to it. */
  readonly appId?: string
}

/**
 * The files of the page-hosted Ethereum read node of test/apps/integrations/node-pages/eth/: one network node, whose page is its script. The install runs the standard's tests through the node and
 * says how many passed. `widen` makes the node ask for the Web3 Score, which an update asks about.
 */
export function nodeFiles (edit: NodeEdit = {}): Files {
  const files = ethNodePageSiteFiles({ ...(edit.widen === true ? {} : { uses: [] }), ...(edit.appId === undefined ? {} : { appId: edit.appId }) })
  return edit.script === true ? { ...files, 'node.js': `${files['node.js'] ?? ''}\n// edited\n` } : files
}

/** What the resolver of `calcFolderFiles` is called on the Integrations page. */
export const CALC_RESOLVER = 'Calc names'

/** The code a folder at `host` defines for the calculator node, which the resolver of `calcFolderFiles` uses. */
export const calcCodeAt = (host: string): string => `CALC_0_1@${host}`

/** What `calcFolderFiles` declares: the standard that defines the folder's code, then the resolver that uses it, then the node that answers it. */
export type CalcStage = 'standard' | 'resolver' | 'node'

/**
 * The files of a folder at `host` that defines a code for its own name and uses it in a name resolver, as it grows through `stage`. A resolver is refused a code that a standard of the
 * same step defines (the registry must hold the standard first), so the standard is declared alone first; the resolver reads as needing a provider until the node that answers the code
 * (a page node, calculatorPageFilesAt of test/apps/integrations/component-node/) is declared. Every file stays in the folder at every stage: the manifest says what is declared.
 */
export function calcFolderFiles (host: string, stage: CalcStage): Files {
  const code = calcCodeAt(host)
  const resolver = fixturensResolverFiles({ title: CALC_RESOLVER, uses: [{ code, why: 'To work out a price for a name.' }] })
  const calculator = calculatorPageFilesAt(host)
  const own = JSON.parse(resolver['.well-known/orivon.json'] ?? '{}') as { assets: string[], integrations: unknown[] }
  const beside = JSON.parse(calculator['.well-known/orivon.json'] as string) as { assets: string[], standards: string[], integrations: Array<{ type: string }> }
  const calculators = stage === 'node' ? beside.integrations : beside.integrations.filter((each) => each.type === 'standard')
  const manifest = { ...own, assets: [...new Set([...own.assets, ...beside.assets])], standards: beside.standards, integrations: [...(stage === 'standard' ? [] : own.integrations), ...calculators] }
  return { ...calculator, ...resolver, '.well-known/orivon.json': JSON.stringify(manifest) }
}

export interface SiteFolder {
  /** The folder's real path. */
  readonly path: string
  /** The folder's own name. */
  readonly name: string
  /** Where the folder is served once it is loaded. */
  readonly origin: string
  /** The host of `origin`. */
  readonly host: string
  /** Replaces what the folder holds with `files`. */
  readonly put: (files: Files) => void
  /** Removes the folder and the temporary directory it was made in. */
  readonly dispose: () => void
}

/** A folder named `name` holding `files`, in a directory of its own made fresh under the system's temp root; `at` makes it under that directory instead, a path that does not change between runs. */
export function siteFolder (name: string, files: Files, at?: string): SiteFolder {
  if (at !== undefined) mkdirSync(at, { recursive: true })
  const parent = at === undefined ? systemTempFolder('orivon-unpacked-') : realpathSync.native(at)
  const path = join(parent, name)
  const put = (next: Files): void => {
    mkdirSync(path, { recursive: true })
    for (const entry of readdirSync(path)) rmSync(join(path, entry), { recursive: true, force: true })
    for (const [file, content] of Object.entries(next)) {
      mkdirSync(dirname(join(path, file)), { recursive: true })
      writeFileSync(join(path, file), content)
    }
  }
  rmSync(path, { recursive: true, force: true })
  put(files)
  const origin = unpackedOrigin(slugOf(path, sha256(path)))
  return { path, name, origin, host: new URL(origin).hostname, put, dispose: () => { rmSync(at === undefined ? parent : path, { recursive: true, force: true }) } }
}

/** The bundle hash of `files` as the SDK prints it: `listedFiles` over the files by canonical path, which is what the install pins. */
export async function bundleHashOf (folder: SiteFolder, files: Files): Promise<string> {
  const read = await listedFiles(folder.origin, new Map(Object.entries(files).map(([path, content]) => [`/${path}`, typeof content === 'string' ? new TextEncoder().encode(content) : content])))
  if (!read.ok) throw new Error(`the files are no bundle: ${read.reason}`)
  return read.bundleHash
}

/** The id a Web3 Score provider files its verdict under for declaration `id` of the folder loaded with `bundleHash`. */
export const providerIdOf = (bundleHash: string, id: string): string => integrationIdOf({ kind: 'pinned', bundleHash, declarationId: id }) ?? ''

/** The switch of Settings > Developer, pressed as a person does: its row, then the switch. Returns the Settings page. */
export async function turnSwitch (app: ElectronApplication, chrome: Page, on: boolean): Promise<Page> {
  const settings = await openSettings(app, chrome, '/developer')
  const toggle = settings.locator('#row-developer-unpacked input[type=checkbox]')
  await toggle.waitFor({ state: 'attached' })
  if (await toggle.isChecked() !== on) await settings.locator('#row-developer-unpacked .switch').click()
  expect(await waitFor(async () => await toggle.isChecked() === on)).toBe(true)
  return settings
}

/** The Unpacked view of the Integrations section, opened from the chrome and drawn. */
export async function openUnpacked (app: ElectronApplication, chrome: Page): Promise<Page> {
  const page = await openIntegrations(app, chrome, '/unpacked')
  await page.waitForSelector('.integrations-body #row-unpacked')
  return page
}

/** The view's header switch. */
export const headerSwitch = (page: Page): Locator => page.locator('#row-unpacked input[type=checkbox]')

/** The "Add folder..." button. */
export const addButton = (page: Page): Locator => page.getByRole('button', { name: 'Add folder...', exact: true })

/** The card of the folder named `name`: found by the last part of the path line, because the card's title is the integration's name and a folder is told apart by where it is. */
export const cardOf = (page: Page, name: string): Locator => page.locator('.unpacked-card', { has: page.locator('.unpacked-path', { hasText: new RegExp(`[\\\\/]${name}$`) }) })

/** A button of a card by its words (the second press of Remove reads differently, so the first words are matched). */
export const cardButton = (card: Locator, words: string): Locator => card.locator('button', { hasText: words })

export interface CardFacts {
  readonly name: string
  readonly path: string
  readonly bundle: string
  readonly host: string
  readonly ids: string[]
  readonly state: string
  readonly last: string
  readonly buttons: string[]
}

/** What a card says, line by line. */
export async function readCard (card: Locator): Promise<CardFacts> {
  return await card.evaluate((element) => {
    const text = (selector: string): string => element.querySelector(selector)?.textContent ?? ''
    return {
      name: text('.unpacked-name'),
      path: text('.unpacked-path'),
      bundle: text('.unpacked-bundle'),
      host: text('.unpacked-host'),
      ids: Array.from(element.querySelectorAll('.unpacked-ids li')).map((item) => item.textContent ?? ''),
      state: `${text('.card-words')}${element.querySelector('.unpacked-detail') === null ? '' : ` ${text('.unpacked-detail')}`}`,
      last: text('.unpacked-last'),
      buttons: Array.from(element.querySelectorAll('button')).map((button) => button.textContent ?? '')
    }
  })
}

/** The folders the browser wrote down in the profile: `<profile>/integrations/unpacked.json`. */
export function writtenFolders (userData: string): Array<{ origin: string, path: string, bundleHash: string }> {
  try {
    return (JSON.parse(readFileSync(join(userData, 'integrations', 'unpacked.json'), 'utf8')) as { folders: Array<{ origin: string, path: string, bundleHash: string }> }).folders
  } catch {
    return []
  }
}

/** The count the index shows beside the Unpacked line, or null while it shows none (the switch is off). The page goes back to the index by the link when it is on a place. */
export async function unpackedCount (page: Page): Promise<string | null> {
  if (await backLink(page).count() > 0) {
    await backLink(page).click()
    await page.waitForSelector('.integrations-body .index-list')
  }
  const count = indexRow(page, 'Unpacked').locator('.index-count')
  return await count.count() === 0 ? null : await count.textContent()
}

/** A folder another tool made (the SDK's `init`), described as `siteFolder` describes one it made: its real path, its name and where it is served once loaded. Nothing here writes to it. */
export function folderAt (path: string): Pick<SiteFolder, 'path' | 'name' | 'origin' | 'host'> {
  const real = realpathSync.native(path)
  const origin = unpackedOrigin(slugOf(real, sha256(real)))
  return { path: real, name: basename(real), origin, host: new URL(origin).hostname }
}

/** The question an add or a reload opened, drawn and past its guard; when none opens, the words the page shows say why. */
export async function openQuestion (app: ElectronApplication, page: Page): Promise<Page> {
  let panel: Page
  try {
    panel = await waitQuestion(app, 90_000)
  } catch (error) {
    throw new Error(`no question opened; the page says ${JSON.stringify(await page.locator('.integrations-body .banner').allTextContents())} and its cards ${JSON.stringify(await page.locator('.unpacked-card').allTextContents())}`, { cause: error })
  }
  await panel.waitForSelector('.q:not(.arming)')
  return panel
}

/** Waits until `card` says the bundle `hash`: the answer to a reload that moved the files. */
export const showsBundle = async (card: Locator, hash: string): Promise<boolean> => await waitFor(async () => (await card.locator('.unpacked-bundle').textContent().catch(() => null)) === `Bundle ${hash}`, 60_000)
