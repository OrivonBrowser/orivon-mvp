import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { isFailureToast, isToastCode, REPORT_LABEL, showFailure, showToast, toastAction, toastView, TOAST_TEXT } from '../toast.js'
import type { ToastCode } from '../toast.js'
import { fakeWindow } from './support.js'

describe('toastView', () => {
  it('carries a fixed text and tone, and a file name beside it, never inside it', () => {
    expect(toastView('saved', 'report.pdf')).toEqual({ text: 'Saved', name: 'report.pdf', tone: 'ok', sticky: false })
    expect(toastView('cannotSave')).toEqual({ text: 'This page cannot be saved', tone: 'error', sticky: false })
  })

  it('keeps only the message for work still going on', () => {
    expect(toastView('savingPdf').sticky).toBe(true)
    expect(Object.entries(TOAST_TEXT).filter(([, entry]) => 'sticky' in entry).map(([code]) => code)).toEqual(['savingPdf'])
  })

  it('offers Save as PDF from the no-printer message and from no other', () => {
    expect(toastView('noPrinter')).toMatchObject({ action: 'Save as PDF' })
    expect(toastAction('noPrinter')).toBe('page.pdf')
    expect(toastAction('saved')).toBeUndefined()
  })
})

describe('the failures that offer a report', () => {
  it('are Orivon\'s own, not the page\'s nature or the person\'s mail program', () => {
    const failures = (Object.keys(TOAST_TEXT) as ToastCode[]).filter(isFailureToast)
    expect(failures).toEqual(['pdfFailed', 'saveFailed', 'printFailed', 'copyFailed', 'shotFailed', 'linkCopyFailed', 'localFilesUnsafe'])
    for (const code of ['mailFailed', 'cannotSave', 'noSource', 'notReadable', 'noPrinter', 'saved'] as const) expect(isFailureToast(code)).toBe(false)
  })

  it('carry the Report link, and a message that is not one of them does not', () => {
    expect(toastView('pdfFailed')).toEqual({ text: 'Could not save the PDF', tone: 'error', sticky: false, action: REPORT_LABEL })
    expect(toastView('mailFailed')).not.toHaveProperty('action')
    expect(toastView('cannotSave')).not.toHaveProperty('action')
    expect(toastAction('pdfFailed')).toBeUndefined()
  })
})

describe('isToastCode', () => {
  it('accepts only a code the table has', () => {
    expect(isToastCode('saved')).toBe(true)
    expect(isToastCode('toString')).toBe(false)
    expect(isToastCode(3)).toBe(false)
  })
})

describe('showToast', () => {
  it('asks the window\'s toast overlay to show the code and the name', () => {
    const { window, show } = fakeWindow()
    showToast(window, 'saved', 'a.png')
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'saved', name: 'a.png' })
  })

  it('carries the path a saved file can be shown at', () => {
    const { window, show } = fakeWindow()
    showToast(window, 'saved', 'a.png', '/out/a.png')
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'saved', name: 'a.png', revealPath: '/out/a.png' })
  })

  it('never throws, whatever the overlay does', () => {
    const { window } = fakeWindow()
    window.overlays.show = vi.fn(() => { throw new Error('gone') })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => { showToast(window, 'saved') }).not.toThrow()
    error.mockRestore()
  })
})

describe('a failure shown', () => {
  const noted: NewProblem[] = []
  afterEach(() => { setProblemNoter(() => undefined); noted.length = 0 })
  const noting = (): void => { setProblemNoter((problem) => { noted.push(problem); return '0123456789abcdef' }) }

  it('is noted by main with the toast\'s words and code, and the error only as detail', () => {
    noting()
    const { window, show } = fakeWindow()
    showFailure(window, 'pdfFailed', new Error('render'))
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'page-tools', summary: 'Could not save the PDF', code: 'pdfFailed' })
    expect(noted[0]?.detail).toContain('render')
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'pdfFailed', problemId: '0123456789abcdef' })
  })

  it('takes a state as detail as well, and none', () => {
    noting()
    const { window } = fakeWindow()
    showFailure(window, 'printFailed', 'the page had crashed')
    showFailure(window, 'shotFailed')
    expect(noted.map((problem) => problem.detail)).toEqual(['the page had crashed', undefined])
    expect(noted.map((problem) => problem.code)).toEqual(['printFailed', 'shotFailed'])
  })

  it('is noted when shown through showToast too, so a caller cannot show one without its note', () => {
    noting()
    const { window, show } = fakeWindow()
    showToast(window, 'linkCopyFailed')
    expect(noted).toMatchObject([{ area: 'page-tools', summary: 'Could not copy the link', code: 'linkCopyFailed' }])
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'linkCopyFailed', problemId: '0123456789abcdef' })
  })

  it('still shows when diagnostics is not running, with no note to open', () => {
    const { window, show } = fakeWindow()
    showFailure(window, 'copyFailed', new Error('clipboard'))
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'copyFailed' })
  })

  it('shows even if noting throws', () => {
    setProblemNoter(() => { throw new Error('gone') })
    const { window, show } = fakeWindow()
    showFailure(window, 'saveFailed')
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'saveFailed' })
  })

  it('is not noted for a message that is not Orivon\'s failure', () => {
    noting()
    const { window, show } = fakeWindow()
    showToast(window, 'mailFailed')
    showToast(window, 'cannotSave')
    showToast(window, 'saved', 'a.png', '/out/a.png')
    expect(noted).toEqual([])
    expect(show).toHaveBeenCalledWith('toast', undefined, { code: 'mailFailed' })
  })
})
