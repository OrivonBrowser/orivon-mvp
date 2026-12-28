import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { AN_APP_ON_THIS_COMPUTER } from '../../integrations/scheme-holder.js'
import { desktopFileDirs, desktopName, linuxLinkApp, readDesktopFile } from '../linux-link-handler.js'
import type { LinuxLinkHost } from '../linux-link-handler.js'

const TELEGRAM = '[Desktop Entry]\nType=Application\nName[de]=Telegram (deutsch)\nName=Telegram Desktop\nExec=telegram-desktop -- %u\n\n[Desktop Action Quit]\nName=Quit Telegram\n'

const host = (stdout: string | Error, files: Record<string, string> = {}): { run: Mock<LinuxLinkHost['run']>, readDesktopFile: Mock<LinuxLinkHost['readDesktopFile']> } => ({
  run: vi.fn<LinuxLinkHost['run']>(async () => { if (stdout instanceof Error) throw stdout; return stdout }),
  readDesktopFile: vi.fn<LinuxLinkHost['readDesktopFile']>(async (id) => files[id])
})

describe('the program a Linux system hands the links of a scheme to', () => {
  it('asks xdg-mime for the scheme handler and names the program by the Name of its desktop file, never by the raw id', async () => {
    const fake = host('org.telegram.desktop._7b3ae22196176b40727029c896276d28.desktop\n', { 'org.telegram.desktop._7b3ae22196176b40727029c896276d28.desktop': TELEGRAM })
    expect(await linuxLinkApp(fake, 'tg', 'Orivon')).toBe('Telegram Desktop')
    expect(fake.run).toHaveBeenCalledWith('xdg-mime', ['query', 'default', 'x-scheme-handler/tg'])
  })

  it('is nobody when xdg-mime answers with nothing, which is how it says no program opens the scheme', async () => {
    expect(await linuxLinkApp(host(''), 'tg', 'Orivon')).toBe('')
    expect(await linuxLinkApp(host('  \n'), 'tg', 'Orivon')).toBe('')
  })

  it('cannot say, rather than says nobody, when xdg-mime is missing, fails or runs out of time', async () => {
    await expect(linuxLinkApp(host(Object.assign(new Error('spawn xdg-mime ENOENT'), { code: 'ENOENT' })), 'tg', 'Orivon')).rejects.toThrow(/ENOENT/)
    await expect(linuxLinkApp(host(new Error('Command failed: xdg-mime')), 'tg', 'Orivon')).rejects.toThrow()
  })

  it('shows a program whose desktop file has no readable name as an app on this computer', async () => {
    expect(await linuxLinkApp(host('some.app.desktop\n'), 'tg', 'Orivon')).toBe(AN_APP_ON_THIS_COMPUTER)
    expect(await linuxLinkApp(host('some.app.desktop\n', { 'some.app.desktop': '[Desktop Entry]\nType=Application\n' }), 'tg', 'Orivon')).toBe(AN_APP_ON_THIS_COMPUTER)
    expect(await linuxLinkApp(host('some.app.desktop\n', { 'some.app.desktop': '[Desktop Entry]\nName=\n' }), 'tg', 'Orivon')).toBe(AN_APP_ON_THIS_COMPUTER)
  })

  it('reads no file for an id that is not a plain desktop file name, so what xdg-mime prints never picks a path', async () => {
    for (const id of ['../../etc/passwd.desktop', '/etc/passwd', 'a/b.desktop', 'not-a-desktop-file', '.desktop']) {
      const fake = host(`${id}\n`)
      expect(await linuxLinkApp(fake, 'tg', 'Orivon'), id).toBe(AN_APP_ON_THIS_COMPUTER)
      expect(fake.readDesktopFile, id).not.toHaveBeenCalled()
    }
  })

  it('is nobody when the program is the browser itself, by its id or by its name', async () => {
    expect(await linuxLinkApp(host('orivon.desktop\n'), 'tg', 'Orivon')).toBe('')
    expect(await linuxLinkApp(host('orivon-source.desktop\n'), 'tg', 'Orivon')).toBe('')
    expect(await linuxLinkApp(host('x.desktop\n', { 'x.desktop': '[Desktop Entry]\nName=Orivon (source)\n' }), 'tg', 'Orivon')).toBe('')
  })

  it('keeps a name to one line of at most sixty characters, with no control characters', async () => {
    const name = await linuxLinkApp(host('x.desktop\n', { 'x.desktop': `[Desktop Entry]\nName=Bad\u0007 \u001b[31mApp${'z'.repeat(80)}\n` }), 'tg', 'Orivon')
    expect(name.length).toBeLessThanOrEqual(60)
    expect(name).not.toMatch(/[\u0000-\u001f\u007f]/u)
    expect(name.startsWith('Bad')).toBe(true)
  })
})

describe('the Name of a desktop file', () => {
  it('is the unlocalised Name of the Desktop Entry group, not a translation and not an action\'s', () => {
    expect(desktopName(TELEGRAM)).toBe('Telegram Desktop')
    expect(desktopName('[Desktop Action A]\nName=Action\n[Desktop Entry]\nName=Real\n')).toBe('Real')
    expect(desktopName('# a comment\n[Desktop Entry]\r\nName = Spaced \r\n')).toBe('Spaced')
    expect(desktopName('[Desktop Entry]\nName[de]=Nur Deutsch\n')).toBeUndefined()
    expect(desktopName('')).toBeUndefined()
  })
})

describe('where desktop files are looked for', () => {
  it('lists the user\'s data directory, then each of the system\'s, as the XDG base directory specification orders them', () => {
    expect(desktopFileDirs({ XDG_DATA_HOME: '/h/data', XDG_DATA_DIRS: '/a:/b' }, '/home/p')).toEqual(['/h/data/applications', '/a/applications', '/b/applications'])
    expect(desktopFileDirs({}, '/home/p')).toEqual(['/home/p/.local/share/applications', '/usr/local/share/applications', '/usr/share/applications'])
    expect(desktopFileDirs({ XDG_DATA_HOME: 'relative', XDG_DATA_DIRS: 'also/relative:/ok' }, '/home/p')).toEqual(['/home/p/.local/share/applications', '/ok/applications'])
  })

  it('finds a file in the first directory that has it, and reads nothing from a directory that does not', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-desktop-'))
    mkdirSync(join(root, 'first', 'applications'), { recursive: true })
    mkdirSync(join(root, 'second', 'applications'), { recursive: true })
    writeFileSync(join(root, 'second', 'applications', 'tg.desktop'), '[Desktop Entry]\nName=Second\n')
    writeFileSync(join(root, 'second', 'applications', 'both.desktop'), '[Desktop Entry]\nName=Second\n')
    writeFileSync(join(root, 'first', 'applications', 'both.desktop'), '[Desktop Entry]\nName=First\n')
    const dirs = [join(root, 'first', 'applications'), join(root, 'second', 'applications'), join(root, 'missing', 'applications')]
    expect(await readDesktopFile(dirs, 'tg.desktop')).toContain('Name=Second')
    expect(await readDesktopFile(dirs, 'both.desktop')).toContain('Name=First')
    expect(await readDesktopFile(dirs, 'none.desktop')).toBeUndefined()
  })
})
