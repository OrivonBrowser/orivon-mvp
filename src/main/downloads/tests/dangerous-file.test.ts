import { describe, expect, it } from 'vitest'
import { isDangerousFile } from '../dangerous-file.js'

describe('isDangerousFile', () => {
  it.each(['setup.exe', 'SETUP.EXE', 'run.sh', 'a.AppImage', 'x.msi', 'y.ps1', 'z.jar', 'app.apk', 'f.desktop', 'p.js', 'k.dmg'])('says %s is dangerous', (name) => {
    expect(isDangerousFile(name, '')).toBe(true)
  })

  it.each([
    'a.vbe', 'a.wsh', 'a.ws', 'a.cpl', 'a.msc', 'a.msp', 'a.mst', 'a.chm', 'a.scf', 'a.url', 'a.website', 'a.inf', 'a.gadget',
    'a.application', 'a.appref-ms', 'a.settingcontent-ms', 'a.xbap', 'a.iso', 'a.img', 'a.vhd', 'a.vhdx', 'a.psm1', 'a.psd1',
    'a.ps1xml', 'a.terminal', 'a.workflow', 'a.scpt', 'a.applescript', 'a.mpkg', 'a.webloc', 'a.inetloc', 'a.fileloc', 'a.py', 'a.pl'
  ])('says %s is dangerous too', (name) => {
    expect(isDangerousFile(name, '')).toBe(true)
  })

  it.each([
    // Office add-ins and compiled databases.
    'a.xll', 'a.xla', 'a.xlam', 'a.ppa', 'a.ppam', 'a.ade', 'a.adp', 'a.mde', 'a.accde', 'a.mda', 'a.accda',
    // Shells besides sh and bash, and the macOS Terminal's other script.
    'a.csh', 'a.ksh', 'a.zsh', 'a.fish', 'a.tool',
    // Python in its packed and compiled forms.
    'a.pyz', 'a.pyzw', 'a.pyc', 'a.pyo',
    // Windows packages that update, install or diagnose the system.
    'a.msu', 'a.diagcab', 'a.diagpkg', 'a.appinstaller', 'a.ppkg', 'a.vsto',
    // Windows files that open a remote place or a set-up of their choosing.
    'a.library-ms', 'a.search-ms', 'a.searchconnector-ms', 'a.theme', 'a.themepack', 'a.deskthemepack', 'a.wsb', 'a.rdp', 'a.sct', 'a.shb', 'a.shs', 'a.hlp'
  ])('says %s is dangerous as well', (name) => {
    expect(isDangerousFile(name, '')).toBe(true)
  })

  it('is not put off by dots or spaces after the extension, which Windows drops', () => {
    expect(isDangerousFile('setup.exe. ', '')).toBe(true)
    expect(isDangerousFile('setup.exe..', '')).toBe(true)
  })

  it.each(['a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.accdb', 'a.zip', 'a.cab', 'a.json', 'a.md', 'a.ts'])('does not hold %s', (name) => {
    expect(isDangerousFile(name, '')).toBe(false)
  })

  it('goes by the last extension, so a double extension does not hide one', () => {
    expect(isDangerousFile('photo.jpg.exe', 'image/jpeg')).toBe(true)
    expect(isDangerousFile('setup.exe.txt', 'text/plain')).toBe(false)
  })

  it('catches an executable content type whatever the name says', () => {
    expect(isDangerousFile('download.bin', 'application/x-msdownload')).toBe(true)
    expect(isDangerousFile('download.bin', 'application/x-sh; charset=utf-8')).toBe(true)
  })

  it('leaves ordinary files alone', () => {
    expect(isDangerousFile('report.pdf', 'application/pdf')).toBe(false)
    expect(isDangerousFile('file.bin', 'application/octet-stream')).toBe(false)
    expect(isDangerousFile('noextension', '')).toBe(false)
    expect(isDangerousFile('endsindot.', '')).toBe(false)
  })
})
