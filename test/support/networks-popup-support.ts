// What the specs of the Available networks popup share: opening it from the toolbar button, reading its cards and the mark on each, and
// the settings file the switches that write a setting write to.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { evaluateRetrying, waitFor } from './smoke-helpers.mjs'

export const popupOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())

export async function openPopup (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.locator('#networks-btn').click()
  expect(await waitFor(() => popupOf(app) !== undefined)).toBe(true)
  const popup = popupOf(app) as Page
  await popup.waitForSelector('.card')
  return popup
}

export interface CardRead { readonly id: string, readonly name: string, readonly status: string, readonly on: boolean, readonly disabled: boolean, readonly note: string }

export async function cards (popup: Page): Promise<CardRead[]> {
  // The nodes' own list: the cards of the packages the build adds, which draw while a node they need is not set up, are in the integrations' list below it.
  return await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLElement>('#cards .card')).map((card) => {
    const control = card.querySelector<HTMLButtonElement>('.switch')
    return {
      id: card.dataset['id'] ?? '',
      name: card.querySelector('.card-name')?.textContent ?? '',
      status: card.querySelector('.card-status')?.textContent ?? '',
      on: control?.getAttribute('aria-checked') === 'true',
      disabled: control?.disabled ?? false,
      note: card.querySelector('.card-note')?.textContent ?? ''
    }
  }))
}

/** The mark on each card, and whether the browser decoded it: a file the page may not load, or one that is not there, has no width. */
export async function marksOf (popup: Page): Promise<Array<{ readonly id: string, readonly drawn: boolean }>> {
  return await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLImageElement>('#cards .card .card-mark')).map((mark) => ({
    id: mark.closest<HTMLElement>('.card')?.dataset['id'] ?? '',
    drawn: !mark.hidden && mark.complete && mark.naturalWidth > 0
  })))
}

/** What a node's card says beyond its status: the one line of its package, and the mark it wears (the address it shows and whether the browser decoded it). */
export async function cardDetailsOf (popup: Page, id: string): Promise<{ readonly does: string, readonly mark: string, readonly drawn: boolean } | undefined> {
  const card = popup.locator(`#cards .card[data-id="${id}"]`)
  if (await card.count() === 0) return undefined
  const mark = await card.locator('.card-mark').evaluate((image) => {
    const picture = image as HTMLImageElement
    return { src: picture.getAttribute('src') ?? '', drawn: !picture.hidden && picture.complete && picture.naturalWidth > 0 }
  })
  return { does: await card.locator('.card-does').textContent() ?? '', mark: mark.src, drawn: mark.drawn }
}

export const cardOf = async (popup: Page, id: string): Promise<CardRead | undefined> => (await cards(popup)).find((card) => card.id === id)

export async function settingsFile (app: ElectronApplication): Promise<Record<string, unknown>> {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  try {
    const parsed = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values?: Record<string, unknown>, settings?: Record<string, unknown> }
    return parsed.values ?? parsed.settings ?? parsed
  } catch {
    return {}
  }
}
