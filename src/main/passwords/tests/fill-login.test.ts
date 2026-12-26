import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { FormCommand } from '../form-message.js'
import { fillGenerated, fillLogin, fillTrace } from '../fill-login.js'
import { accountHandle } from '../passwords-provider.js'
import { builtInRef, vaultCodeRig } from './vault-code-rig.js'

const ORIGIN = 'https://site.example'
const BUILT_IN = accountHandle(builtInRef(vaultCodeRig().vault))

/** A tab whose top frame is as Electron gives it: its address, and the origin of the document that committed there. */
function page (url = `${ORIGIN}/login`, destroyed = false, origin = new URL(url).origin): { wc: WebContents, frame: { url: string, origin: string } } {
  const frame = { url, origin }
  return { wc: { isDestroyed: () => destroyed, mainFrame: frame } as unknown as WebContents, frame }
}

describe('fillLogin', () => {
  it('reads the password through PASSWORD_0_1 and sends it with the username to the page, which marks the login used', async () => {
    const { vault, code } = vaultCodeRig()
    const login = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    const send = vi.fn<(wc: WebContents, origin: string, command: FormCommand) => boolean>(() => true)
    expect(await fillLogin(page().wc, code, BUILT_IN, login?.id ?? '', send)).toBe(true)
    expect(send).toHaveBeenCalledWith(expect.anything(), ORIGIN, { type: 'fill', username: 'ada', password: 'pw', both: false })
    expect(vault.list(ORIGIN)[0]?.used).toBeGreaterThan(0)
  })

  it('fills nothing for a login of another origin than the page\'s, whatever id the chooser sent', async () => {
    const { vault, code } = vaultCodeRig()
    const other = await vault.save({ origin: 'https://other.example', username: 'x', password: 'pw' })
    const send = vi.fn(() => true)
    expect(await fillLogin(page().wc, code, BUILT_IN, other?.id ?? '', send)).toBe(false)
    expect(send).not.toHaveBeenCalled()
    expect(vault.list('https://other.example')[0]?.used).toBe(0)
  })

  it('fills nothing for an Account it cannot name, or one that cannot answer', async () => {
    const { vault, code } = vaultCodeRig('private')
    const send = vi.fn(() => true)
    expect(await fillLogin(page().wc, code, 'builtin:nobody nothing', 'any', send)).toBe(false)
    expect(await fillLogin(page().wc, code, BUILT_IN, 'any', send)).toBe(false)
    expect(vault.list()).toEqual([])
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a page that is not http or https, and a destroyed one', async () => {
    const { vault, code } = vaultCodeRig()
    const login = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    const send = vi.fn(() => true)
    expect(await fillLogin(page('file:///tmp/x.html').wc, code, BUILT_IN, login?.id ?? '', send)).toBe(false)
    expect(await fillLogin(page(undefined, true).wc, code, BUILT_IN, login?.id ?? '', send)).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('gives nothing to a document that has the site\'s address and is not of the site', async () => {
    const reveal = vi.fn()
    const send = vi.fn(() => true)
    expect(await fillLogin(page(undefined, false, 'null').wc, { reveal }, BUILT_IN, 'login', send)).toBe(false)
    expect(reveal).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    const { wc, frame } = page(undefined, false, 'null')
    const sent: unknown[] = []
    ;(frame as { send?: (channel: string, command: unknown) => void }).send = (_channel, command) => { sent.push(command) }
    expect(fillGenerated(wc, ORIGIN, 'Generated-Pw')).toBe(false)
    expect(sent).toEqual([])
  })

  it('refuses a login whose password is gone', async () => {
    const { vault, code } = vaultCodeRig()
    const login = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    vi.spyOn(vault, 'reveal').mockResolvedValue(undefined)
    const send = vi.fn(() => true)
    expect(await fillLogin(page().wc, code, BUILT_IN, login?.id ?? '', send)).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('passes the real check through: a page that moved while the password was read gets nothing', async () => {
    const { vault, code } = vaultCodeRig()
    const login = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    const { wc, frame } = page()
    const sent: unknown[] = []
    ;(frame as { send?: (channel: string, command: unknown) => void }).send = (_channel, command) => { sent.push(command) }
    const reveal = vault.reveal.bind(vault)
    vault.reveal = async (id) => { const password = await reveal(id); frame.url = 'https://evil.example/'; frame.origin = 'https://evil.example'; return password }
    expect(await fillLogin(wc, code, BUILT_IN, login?.id ?? '')).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('fillGenerated', () => {
  it('sends the password to every password field and no username', () => {
    const send = vi.fn(() => true)
    expect(fillGenerated(page().wc, ORIGIN, 'Generated-Pw', send)).toBe(true)
    expect(send).toHaveBeenCalledWith(expect.anything(), ORIGIN, { type: 'fill', username: null, password: 'Generated-Pw', both: true })
  })
})

describe('fillTrace', () => {
  it('says how many password boxes a fill reached, and whether an account box too', () => {
    expect(fillTrace({ boxes: 2, username: false })).toEqual({ level: 'info', text: '[passwords] a fill reached the page: 2 password boxes' })
    expect(fillTrace({ boxes: 1, username: true })).toEqual({ level: 'info', text: '[passwords] a fill reached the page: 1 password box and its account box' })
  })

  it('warns when a fill found no password box, which is a fill that did nothing', () => {
    expect(fillTrace({ boxes: 0, username: false })).toEqual({ level: 'warn', text: '[passwords] a fill reached a page that had no password box to put it in' })
  })
})
