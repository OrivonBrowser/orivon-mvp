// The guard's own tests. It exists to keep every question the browser asks inside the tab's own window, and the
// ways someone would route around it -- bracket access, a destructured import, an alias, hiding the call in a
// comment, a method chosen at run time -- each get a test of their own: a guard that only catches the obvious
// spelling catches nothing a copy-paste would not have written differently.
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALLOWED_FILES, blankComments, checkNativeDialogs, NOTIFICATION_FILES } from '../native-dialogs.mjs'

/** A git repo whose tracked files are exactly those given. */
const repo = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'orivon-native-dialogs-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, body] of Object.entries(files)) {
    const full = join(root, name)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, body)
  }
  execFileSync('git', ['add', '-A'], { cwd: root })
  return root
}

const offenders = (files: Record<string, string>) => checkNativeDialogs(repo(files)).offenders.map((o) => `${o.file}:${o.line}`)

describe('what it refuses', () => {
  it('fails a stray showMessageBox in src/main', () => {
    const result = checkNativeDialogs(repo({ 'src/main/foo.ts': 'import { dialog } from \'electron\'\nawait dialog.showMessageBox({ message: \'x\' })\n' }))
    expect(result.ok).toBe(false)
    expect(result.offenders).toEqual([{ file: 'src/main/foo.ts', line: 2, text: 'await dialog.showMessageBox({ message: \'x\' })' }])
  })

  it.each([
    ['the sync form', 'dialog.showMessageBoxSync(win, {})'],
    ['the error box', 'dialog.showErrorBox(\'t\', \'c\')'],
    ['bracket access', 'dialog[\'showMessageBox\']({})'],
    ['bracket access with double quotes', 'dialog["showMessageBoxSync"]({})'],
    ['optional chaining', 'dialog?.showMessageBox({})'],
    ['a destructured import', 'const { showMessageBox } = dialog'],
    ['a destructure that renames', 'const { showMessageBox: box } = dialog'],
    ['an alias', 'const box = dialog.showMessageBox'],
    ['a method chosen at run time', 'dialog[method]({})'],
    ['a spread of a computed key', 'dialog[`show${kind}`]({})']
  ])('catches %s', (_name, line) => {
    expect(offenders({ 'src/main/a.ts': `${line}\n` })).toEqual(['src/main/a.ts:1'])
  })

  it('catches it in any directory of src', () => {
    expect(offenders({ 'src/broker/transport/a.ts': 'dialog.showMessageBox({})\n', 'src/renderer/b.ts': 'dialog.showErrorBox(\'a\', \'b\')\n' }))
      .toEqual(['src/broker/transport/a.ts:1', 'src/renderer/b.ts:1'])
  })

  it('catches a call that follows a string holding two slashes on the same line', () => {
    expect(offenders({ 'src/main/a.ts': 'const u = \'https://x.example\'; dialog.showMessageBox({})\n' })).toEqual(['src/main/a.ts:1'])
  })
})

describe('what it allows', () => {
  it('passes the allowlisted files', () => {
    const files = Object.fromEntries([...ALLOWED_FILES.keys()].map((name) => [name, 'dialog.showMessageBox({})\n']))
    expect(checkNativeDialogs(repo(files))).toEqual({ ok: true, offenders: [], unreadable: [] })
  })

  it('does not match the OS file pickers', () => {
    expect(offenders({ 'src/main/a.ts': 'await dialog.showOpenDialog({})\nawait dialog.showSaveDialog(win, {})\n' })).toEqual([])
  })

  it('does not match a comment that names it', () => {
    expect(offenders({
      'src/main/a.ts': '// dialog.showMessageBox is not used here\n/* dialog.showErrorBox\n   dialog.showMessageBoxSync */\nconst x = 1 // dialog.showMessageBox\n'
    })).toEqual([])
  })

  it('skips tests and declaration files', () => {
    expect(offenders({
      'src/main/tests/a.test.ts': 'dialog.showMessageBox({})\n',
      'src/main/b.test.ts': 'dialog.showMessageBox({})\n',
      'src/main/c.d.ts': 'declare const showMessageBox: unknown\n'
    })).toEqual([])
  })

  it('does not scan outside src', () => {
    expect(offenders({ 'scripts/a.mjs': 'dialog.showMessageBox({})\n', 'test/b.ts': 'dialog.showMessageBox({})\n' })).toEqual([])
  })

  it('passes a clean tree', () => {
    expect(checkNativeDialogs(repo({ 'src/main/a.ts': 'export const a = 1\n' }))).toEqual({ ok: true, offenders: [], unreadable: [] })
  })
})

describe('operating-system notifications', () => {
  it.each([
    ['a new Notification', 'new Notification({ title: \'x\' }).show()'],
    ['a new Notification through the module', 'new electron.Notification({ title: \'x\' })'],
    ['a new Notification with a space before the call', 'const n = new Notification  ({})'],
    ['a named import', 'import { Notification } from \'electron\''],
    ['a type import', 'import type { Notification } from \'electron\''],
    ['a named import among others', 'import { app, Notification, shell } from \'electron\''],
    ['an import spread over lines', 'import {\n  app,\n  Notification\n} from \'electron\''],
    ['a dynamic import', 'const { Notification, shell } = await import(\'electron\')'],
    ['a required module', 'const { Notification } = require(\'electron\')'],
    ['a member of the module', 'const n = electron.Notification'],
    ['a member of a dynamic import', '(await import(\'electron\')).Notification.isSupported()']
  ])('catches %s', (_name, text) => {
    const result = checkNativeDialogs(repo({ 'src/main/a.ts': `${text}\n` }))
    expect(result.ok).toBe(false)
    expect(result.offenders).toHaveLength(1)
    expect(result.offenders[0]?.file).toBe('src/main/a.ts')
  })

  it('names the line the notification is on', () => {
    expect(offenders({ 'src/main/a.ts': 'const a = 1\nimport {\n  Notification\n} from \'electron\'\n' })).toEqual(['src/main/a.ts:3'])
  })

  it('gives the question panel\'s own file no exception', () => {
    expect(offenders({ 'src/main/shell/question/ask-question.ts': 'new Notification({})\n' })).toEqual(['src/main/shell/question/ask-question.ts:1'])
  })

  it('lets only the file that answers `chrome.notifications` raise one, and no native box there', () => {
    expect([...NOTIFICATION_FILES.keys()]).toEqual(['src/main/extension-platform/apis/notifications.ts'])
    const [file] = NOTIFICATION_FILES.keys()
    const raises = "import { Notification } from 'electron'\nnew Notification({}).show()\n"
    expect(checkNativeDialogs(repo({ [file as string]: raises })).ok).toBe(true)
    expect(checkNativeDialogs(repo({ 'src/main/extension-platform/apis/runtime.ts': raises })).ok).toBe(false)
    expect(checkNativeDialogs(repo({ [file as string]: 'dialog.showErrorBox()\n' })).ok).toBe(false)
  })

  it('does not match words that merely contain the name, a comment, or a page\'s permission code', () => {
    expect(offenders({
      'src/main/a.ts': [
        '// new Notification({}) would raise an operating-system box',
        'export type NotificationDecision = \'allow\' | \'block\'',
        'class NotificationDecisions {}',
        'const siteNotifications = createSiteNotifications()',
        'import { configureSiteNotifications } from \'./permission-gate.js\'',
        'import { NotificationDecisions } from \'./notification-decisions.js\''
      ].join('\n') + '\n'
    })).toEqual([])
  })
})

describe('failing safe', () => {
  it('fails when the directory is not a git tree, rather than reading it as clean', () => {
    const result = checkNativeDialogs(mkdtempSync(join(tmpdir(), 'orivon-not-git-')))
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/could not list/)
  })
})

describe('blankComments', () => {
  it('keeps line numbers and leaves strings alone', () => {
    const out = blankComments('a // b\n/* c\nd */ e\n\'//x\'')
    expect(out.split('\n')).toHaveLength(4)
    expect(out).toContain('\'//x\'')
    expect(out).not.toContain('b')
  })
})
