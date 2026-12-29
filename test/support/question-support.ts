// What an end-to-end spec uses to drive the question panel (src/main/shell/question/) and to prove that no native
// message box was opened. A question is answered the way a person answers it: the real button on the real panel,
// after the guard that keeps a stray click or key from landing on it.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { QuestionChange, QuestionResult, QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { delay, popoverShown, waitFor } from './smoke-helpers.mjs'

type App = ElectronApplication

/**
 * Replaces the native dialog methods with recorders that answer "cancelled" (or button 2, for a message box), so a
 * stray native box neither hangs the run nor goes unnoticed. `pickers` lets an OS picker answer a path instead.
 */
export async function stubNativeDialogs (app: App, pickers: { open?: string[], save?: string } = {}): Promise<void> {
  await app.evaluate(({ dialog }, answers) => {
    const g = globalThis as unknown as { __nativeDialogs: string[] }
    g.__nativeDialogs = []
    const record = (name: string) => (): unknown => {
      g.__nativeDialogs.push(name)
      if (name === 'showMessageBoxSync') return 2
      if (name === 'showErrorBox') return undefined
      if (name === 'showOpenDialog' && answers.open !== undefined) return Promise.resolve({ canceled: false, filePaths: answers.open })
      if (name === 'showSaveDialog' && answers.save !== undefined) return Promise.resolve({ canceled: false, filePath: answers.save })
      return Promise.resolve({ response: 2, checkboxChecked: false, canceled: true, filePaths: [], filePath: '' })
    }
    for (const name of ['showMessageBox', 'showMessageBoxSync', 'showErrorBox', 'showOpenDialog', 'showSaveDialog']) {
      ;(dialog as unknown as Record<string, unknown>)[name] = record(name)
    }
  }, pickers)
}

/** The native dialog methods called since `stubNativeDialogs`. */
export async function nativeDialogsAsked (app: App): Promise<string[]> {
  return await app.evaluate(() => (globalThis as unknown as { __nativeDialogs?: string[] }).__nativeDialogs ?? [])
}

/** The native message boxes asked: always empty while every question is asked in the panel. Spec files end on `expect(await noNativeDialogs(app)).toEqual([])`. */
export async function noNativeDialogs (app: App): Promise<string[]> {
  return (await nativeDialogsAsked(app)).filter((name) => name !== 'showOpenDialog' && name !== 'showSaveDialog')
}

const questionPages = (app: App): Page[] => app.windows().filter((page) => page.url().includes('overlay=question') && !page.isClosed())

/** Whether the panel is on screen. A build without the e2e popover hook (the ordinary build) has none to ask: its question page lives only while its question is open, so the page existing is the answer. */
async function questionShown (app: App): Promise<boolean> {
  const hooked = await app.evaluate(() => (globalThis as unknown as { __orivonDevPopoverShown?: unknown }).__orivonDevPopoverShown !== undefined)
  return hooked ? await popoverShown(app, 'overlay=question') : questionPages(app).length > 0
}

/** The question panel that is on screen and has drawn. */
export async function waitQuestion (app: App, timeoutMs = 20_000): Promise<Page> {
  let found: Page | undefined
  const ok = await waitFor(async () => {
    if (!(await questionShown(app))) return false
    const candidate = questionPages(app).at(-1)
    if (candidate === undefined) return false
    try {
      await candidate.waitForSelector('.q .btn-row .btn', { timeout: 2_000 })
      found = candidate
      return true
    } catch {
      return false
    }
  }, timeoutMs)
  expect(ok).toBe(true)
  return found as Page
}

/** Whether no question panel is on screen. */
export async function questionGone (app: App): Promise<boolean> {
  return !(await questionShown(app))
}

export interface QuestionText {
  origin: string
  title: string
  message: string
  detail: string
  buttons: string[]
  warning: boolean
  /** The words of each switch row, in order (a question that asks for several things at once). */
  choices: string[]
  /** The line under the switches, when it shows. */
  note: string
  /** The asker's score badge beside the origin (`L4 \u00b7 Attila`, `Not rated`), empty when there is none. */
  badge: string
  /** The short lines under the message. */
  facts: string[]
  /** The words of the link under them, empty when the question has none. */
  link: string
  /** The words of the risk chip of each switch row, in order (empty for a row with none), then the question's own. */
  risks: string[]
  /** The line above the buttons that says which need two presses, empty when none does. */
  doubleNote: string
  /** The entries of a pick-one list, and which of them is selected. */
  options: string[]
  picked: string
}

/** What the panel says, as the person reads it. */
export async function readQuestion (page: Page): Promise<QuestionText> {
  return await page.evaluate(() => {
    const text = (selector: string): string => document.querySelector(selector)?.textContent ?? ''
    return {
      origin: text('.q-origin'),
      title: text('.q-title'),
      message: text('.q-message'),
      detail: text('.q-detail'),
      buttons: Array.from(document.querySelectorAll('.q .btn-row .btn')).map((button) => button.textContent ?? ''),
      warning: document.querySelector('.q.q-warning') !== null,
      choices: Array.from(document.querySelectorAll('.q .q-choice .q-choice-message')).map((row) => row.textContent ?? ''),
      note: (document.querySelector('.q .q-note') as HTMLElement | null)?.hidden === false ? document.querySelector('.q .q-note')?.textContent ?? '' : '',
      badge: text('.q .q-badge-text'),
      facts: Array.from(document.querySelectorAll('.q .q-fact')).map((fact) => fact.textContent ?? ''),
      link: text('.q .q-link'),
      risks: Array.from(document.querySelectorAll('.q .q-choice, .q .q-message-row')).map((row) => row.querySelector('.q-chip')?.textContent ?? ''),
      doubleNote: text('.q .q-double'),
      options: Array.from(document.querySelectorAll('.q .q-option .q-option-message')).map((row) => row.textContent ?? ''),
      picked: document.querySelector('.q .q-option.on .q-option-message')?.textContent ?? ''
    }
  })
}

/** What each row of the panel says under its words, by its words: the lines of its detail as drawn, and how many elements it holds (none when it is text alone). */
export async function readChoiceDetails (page: Page): Promise<Array<{ message: string, lines: string[], elements: number }>> {
  return await page.evaluate(() => Array.from(document.querySelectorAll('.q .q-choice')).map((row) => {
    const detail = row.querySelector('.q-choice-detail')
    return { message: row.querySelector('.q-choice-message')?.textContent ?? '', lines: (detail?.textContent ?? '').split('\n').filter((line) => line !== ''), elements: detail?.querySelectorAll('*').length ?? 0 }
  }))
}

/** The number boxes of the rows that ask one (a daily budget): the choice each belongs to, the words around the box, what it holds and whether it is greyed. */
export async function readAmounts (page: Page): Promise<Array<{ choice: string, before: string, value: string, after: string, disabled: boolean }>> {
  return await page.evaluate(() => Array.from(document.querySelectorAll('.q .q-choice')).flatMap((row) => {
    const input = row.querySelector('.q-amount-input') as HTMLInputElement | null
    if (input === null) return []
    return [{ choice: (row.querySelector('.q-switch') as HTMLElement | null)?.dataset['choice'] ?? '', before: row.querySelector('.q-amount-before')?.textContent ?? '', value: input.value, after: row.querySelector('.q-amount-after')?.textContent ?? '', disabled: input.disabled }]
  }))
}

/** Types `text` into the number box of this row and presses Enter, as a person does, and returns what the box shows after the panel has read it back inside the row's bounds (it does so as the key is handled). */
export async function typeAmount (page: Page, choice: string, text: string): Promise<string> {
  const input = page.locator(`.q .q-choice:has(.q-switch[data-choice="${choice}"]) .q-amount-input`)
  await input.fill(text)
  await input.press('Enter')
  return await input.inputValue()
}

/** Types `text` into the number box of the one row a question draws with no switch (a row that is always on), as `typeAmount` does for a row with one. */
export async function typeFixedAmount (page: Page, text: string): Promise<string> {
  const input = page.locator('.q .q-choice.fixed .q-amount-input')
  await input.fill(text)
  await input.press('Enter')
  return await input.inputValue()
}

/** Switches the row of this capability on (or off again) in the panel that is on screen. */
export async function switchRow (page: Page, capability: string, on = true): Promise<void> {
  const row = page.locator(`.q .q-switch[data-choice="${capability}"]`)
  if ((await row.getAttribute('aria-checked')) !== String(on)) await row.click()
  await page.waitForSelector(`.q .q-switch[data-choice="${capability}"][aria-checked="${String(on)}"]`)
}

/** The line above the buttons once it reads `expected` (it follows a switch by a round trip through main), or what it reads when that does not happen. */
export async function waitDoubleNote (page: Page, expected: string): Promise<string> {
  await waitFor(async () => (await readQuestion(page)).doubleNote === expected)
  return (await readQuestion(page)).doubleNote
}

/** The capability ids of the panel's rows, and which of them are switched on. */
export async function readSwitches (page: Page): Promise<Array<{ capability: string, on: boolean }>> {
  return await page.evaluate(() => Array.from(document.querySelectorAll('.q .q-switch')).map((control) => ({ capability: (control as HTMLElement).dataset['choice'] ?? '', on: control.getAttribute('aria-checked') === 'true' })))
}

const gone = (error: unknown): boolean => /closed|destroyed|detached/.test(String(error))

/** What a press came to: the panel closed on it, it waits for a second press, or it only drew the hint to arrive first. */
type Pressed = 'answered' | 'again' | 'hint' | 'nothing'

async function outcomeOf (page: Page): Promise<Pressed> {
  try {
    return await page.evaluate(() => new Promise<Pressed>((resolve) => {
      const started = Date.now()
      const look = (): void => {
        if (document.querySelector('.q .btn.pressed') !== null) { resolve('again'); return }
        if ((document.querySelector('.q .q-hint')?.textContent ?? '') !== '') { resolve('hint'); return }
        if (document.querySelector('.q') === null) { resolve('answered'); return }
        if (Date.now() - started > 1_000) { resolve('nothing'); return }
        setTimeout(look, 25)
      }
      look()
    }))
  } catch (error) {
    if (gone(error)) return 'answered'
    throw error
  }
}

/**
 * Presses the button at `selector` the way a person does. Main arms a double-press button only when the pointer arrives
 * on it after the guard, so the pointer is moved onto another element and then onto the button; the press is then made
 * again while the panel announces a double press, and from the start again when it only showed the hint. A panel that
 * closes under the click is the answer. The panel must already be past its guard (`.q:not(.arming)`).
 */
async function pressButton (page: Page, selector: string, timeout = 20_000): Promise<void> {
  const deadline = Date.now() + timeout
  try {
    while (Date.now() < deadline) {
      await page.locator('.q .q-message').first().hover({ timeout })
      const button = page.locator(selector)
      await button.hover({ timeout })
      await button.click({ timeout })
      const outcome = await outcomeOf(page)
      if (outcome === 'hint') continue
      if (outcome === 'again') await page.locator(selector).click({ timeout })
      return
    }
  } catch (error) {
    if (!gone(error)) throw error
  }
}

/**
 * The `data-button` index of the button with this label. A panel that has none says what it does show, so a failing spec names the question it met instead
 * of the one it waited for.
 */
async function indexOfLabel (page: Page, label: string): Promise<string | undefined> {
  try {
    return (await page.locator(`.q .btn-row .btn:text-is("${label}")`).first().getAttribute('data-button', { timeout: 3_000 })) ?? undefined
  } catch (error) {
    if (gone(error)) throw error
    const shown = await readQuestion(page).catch(() => undefined)
    throw new Error(`no button labelled ${label}: the panel shows ${shown === undefined ? 'nothing readable' : JSON.stringify({ title: shown.title, buttons: shown.buttons })}`)
  }
}

/** Presses the button with this label of a panel already past its guard (twice while the panel asks for a double press). The panel may already be gone by the time the click settles. */
export async function pressLabelled (page: Page, label: string): Promise<void> {
  try {
    const index = await indexOfLabel(page, label)
    if (index === undefined) throw new Error(`no button labelled ${label}`)
    await pressButton(page, `.q .btn-row .btn[data-button="${index}"]`)
  } catch (error) {
    if (!gone(error)) throw error
  }
}

/** Waits out the guard, then presses the button with this label (twice while the panel asks for a double press). `timeoutMs` is how long the question may take to appear. */
export async function answerQuestion (app: App, label: string, timeoutMs?: number): Promise<void> {
  const page = await waitQuestion(app, timeoutMs)
  await page.waitForSelector('.q:not(.arming)')
  await pressLabelled(page, label)
}

/** Waits for the panel and answers it, returning what it said first. */
export async function answerAndRead (app: App, label: string): Promise<QuestionText> {
  const page = await waitQuestion(app)
  const said = await readQuestion(page)
  await answerQuestion(app, label)
  return said
}

/** Waits for the panel and presses its first listed button, the accepting one in every consent question (`Allow`, or `Grant all` where the question is a panel of switches), returning what it said first. */
export async function answerAccepting (app: App, timeoutMs?: number): Promise<QuestionText> {
  const page = await waitQuestion(app, timeoutMs)
  const said = await readQuestion(page)
  await page.waitForSelector('.q:not(.arming)')
  await pressButton(page, '.q .btn-row .btn[data-button="0"]')
  return said
}

/**
 * Runs `work` (typically a call that blocks until a person has answered) and answers every question the panel raises
 * meanwhile with the button labelled `label`, returning what `work` returns. For installs driven through a test hook
 * that await the person's answer.
 */
export async function answeringWith<T> (app: App, label: string, work: Promise<T>): Promise<T> {
  let done = false
  const result = work.finally(() => { done = true })
  const answers = (async () => {
    while (!done) {
      if (!(await questionShown(app).catch(() => false))) { await delay(100); continue }
      const page = questionPages(app).at(-1)
      if (page === undefined) { await delay(100); continue }
      try {
        await page.waitForSelector('.q:not(.arming)', { timeout: 3_000 })
        const index = await indexOfLabel(page, label)
        if (index !== undefined) await pressButton(page, `.q .btn-row .btn[data-button="${index}"]`, 3_000)
      } catch {
        // The panel closed under the click, or `work` ended it: the loop's own check decides whether to go on.
      }
      await delay(100)
    }
  })()
  const value = await result
  await answers
  return value
}

/**
 * Answers every question the panel raises from now on with its first listed button (the accepting one, in every consent
 * question) until `stop` is called or the app closes, and records what each one said. For a spec whose subject is
 * not the question: it only has to be let through.
 */
export function answerEveryQuestion (app: App): { seen: QuestionText[], stop: () => void } {
  const seen: QuestionText[] = []
  let stopped = false
  app.on('close', () => { stopped = true })
  void (async () => {
    while (!stopped) {
      await delay(150)
      try {
        if (!(await questionShown(app))) continue
        const page = questionPages(app).at(-1)
        if (page === undefined) continue
        await page.waitForSelector('.q:not(.arming) .btn-row .btn', { timeout: 3_000 })
        const said = await readQuestion(page)
        await pressButton(page, '.q .btn-row .btn[data-button="0"]', 3_000)
        seen.push(said)
      } catch {
        // The panel closed under the click, or the app is closing: the loop's own check decides whether to go on.
      }
    }
  })()
  return { seen, stop: () => { stopped = true } }
}

/** Puts any question to the person in the tab in front, through the e2e build's test hook (`src/main/shell/question/question-test-hook.ts`); the panel is then driven as a person drives it. `change` is applied to the open question once the panel has drawn it. */
export async function askDevQuestion (app: App, spec: QuestionSpec, change?: QuestionChange): Promise<void> {
  const asked = await app.evaluate((_electron, wanted) => {
    const hook = (globalThis as unknown as { __orivonDevAskQuestion?: { ask: (spec: unknown, change?: unknown) => void } }).__orivonDevAskQuestion
    hook?.ask(wanted.spec, wanted.change)
    return hook !== undefined
  }, { spec, change })
  expect(asked, 'the e2e build has the question test hook').toBe(true)
}

/** Presses the link of the question on screen, which does something for the person and leaves the question open. */
export async function pressQuestionLink (page: Page): Promise<void> {
  await page.locator('.q .q-link').click()
}

/** How many times the link of a question asked through the test hook has been pressed. */
export async function devQuestionLinksPressed (app: App): Promise<number> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevAskQuestion?: { links: { pressed: number } } }).__orivonDevAskQuestion?.links.pressed ?? 0)
}

/** The answers the test hook's questions have been given so far, oldest first. */
export async function devQuestionResults (app: App): Promise<QuestionResult[]> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevAskQuestion?: { results: unknown[] } }).__orivonDevAskQuestion?.results ?? []) as QuestionResult[]
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
export async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}
