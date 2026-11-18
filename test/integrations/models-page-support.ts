// What the specs of the Models page of orivon://settings/integrations share: the page opened on its own address, a row found by the name of its connection, the
// sheets filled in the way a person fills them, and a wait on what the page says. The page is driven through its controls only; what a connection did
// is read through the test build's hook for the models.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect } from 'vitest'
import type { ModelsReply } from '../../src/main/standards/models-domain.js'
import type { ModelRowView, ModelsList } from '../../src/main/standards/models-view.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { ModelRun } from './model-support.js'

/** Opens the Models page and returns it drawn: its buttons are there and the list has been read. */
export async function openModels (run: ModelRun): Promise<Page> {
  const page = await openIntegrations(run.app, run.chrome, '/models')
  await page.waitForSelector('.models .models-add button')
  await page.waitForSelector('.models .empty-state:not([hidden]), .models .model-row')
  return page
}

/** A request of the `models` domain sent through the page's own channel to main, as the page sends it, and what main answered. */
export async function modelsRequest<T = ModelsReply> (page: Page, body: Record<string, unknown>): Promise<T> {
  return await page.evaluate(async (command) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('models', command), body) as T
}

/** The list the page is told now, and the row of one connection in it. */
export const listedModels = async (page: Page): Promise<ModelsList> => await modelsRequest<ModelsList>(page, { type: 'list' })
export async function rowListed (page: Page, id: string): Promise<ModelRowView> {
  const row = (await listedModels(page)).rows.find((each) => each.id === id)
  if (row === undefined) throw new Error(`the list holds no connection ${id}`)
  return row
}

export const rowOf = (page: Page, name: string): Locator => page.locator('.model-row', { hasText: name })
export const rowNames = async (page: Page): Promise<string[]> => await page.locator('.model-row .model-name').allTextContents()
export const sheetOf = (page: Page): Locator => page.locator('.models-sheet .model-sheet')
export const noticeOf = (page: Page): Locator => page.locator('.models > .banner')

/** Waits until `read` returns text that matches, and returns it; fails with what was last read. */
export async function textWhen (read: () => Promise<string>, wanted: RegExp, timeoutMs = 20_000): Promise<string> {
  let seen = ''
  const found = await waitFor(async () => { seen = await read().catch(() => ''); return wanted.test(seen) }, timeoutMs)
  expect(found, `waiting for ${String(wanted)}, the page read: ${seen}`).toBe(true)
  return seen
}

/** Presses one of the buttons that open a sheet, and waits for the sheet. */
export async function openSheet (page: Page, button: string): Promise<Locator> {
  await page.locator('.models-add button', { hasText: button }).click()
  const sheet = sheetOf(page)
  await sheet.waitFor()
  return sheet
}

/** Fills the sheet of an API key and presses Add. The key is typed into the masked field only. */
export async function addKeyConnection (page: Page, input: { kind: string, name: string, key: string }): Promise<void> {
  const sheet = await openSheet(page, 'Add an API key')
  await sheet.locator('select').selectOption(input.kind)
  await sheet.locator('label.field', { hasText: 'Name' }).locator('input').fill(input.name)
  await sheet.locator('input[type=password]').fill(input.key)
  await sheet.locator('button.primary', { hasText: 'Add' }).click()
}

/** Fills the sheet of a server and presses Add. */
export async function addServerConnection (page: Page, input: { kind: string, name: string, address: string }): Promise<void> {
  const sheet = await openSheet(page, 'Add a server on this computer')
  await sheet.locator('select').selectOption(input.kind)
  await sheet.locator('label.field', { hasText: 'Name' }).locator('input').fill(input.name)
  await sheet.locator('input[aria-label="Address of the server"]').fill(input.address)
  await sheet.locator('button.primary', { hasText: 'Add' }).click()
}

/** The health line of a row. */
export const healthOf = async (page: Page, name: string): Promise<string> => (await rowOf(page, name).locator('.model-health').textContent()) ?? ''
export const buttonsOf = async (page: Page, name: string): Promise<string[]> => await rowOf(page, name).locator('.model-actions button').allTextContents()

/** Whether the profile's settings file holds the setting about calling a connection paid per request when a plan is spent as on. */
export function fallbackOnDisk (profile: string): boolean {
  try {
    const stored = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }
    return stored.values?.['models.fallbackToPerRequest'] === true
  } catch {
    return false
  }
}

/** The select of a row that chooses the model, and the one that chooses the effort: found by their labels, as a screen reader finds them. */
export const modelSelectOf = (page: Page, name: string): Locator => rowOf(page, name).getByLabel('Model', { exact: true })
export const effortSelectOf = (page: Page, name: string): Locator => rowOf(page, name).getByLabel('Effort', { exact: true })

/** What a select offers, in order, and the option it shows. */
export const optionsOf = async (select: Locator): Promise<string[]> => await select.locator('option').allTextContents()
export const shownIn = async (select: Locator): Promise<string> => await select.evaluate((element: HTMLSelectElement) => element.selectedOptions[0]?.textContent ?? '')

/** The line a row says under its choice (a description, or what is gone) and the one that says what main refused. */
export const choiceNotes = async (page: Page, name: string): Promise<string[]> => await rowOf(page, name).locator('.model-choice-note').allTextContents()
export const refusalOf = async (page: Page, name: string): Promise<string> => (await rowOf(page, name).locator('.model-choice-refusal').textContent().catch(() => '')) ?? ''
