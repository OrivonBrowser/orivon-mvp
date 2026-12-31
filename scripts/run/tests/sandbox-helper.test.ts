import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sandboxHint } from '../sandbox-helper.mjs'

const HELPER = '/home/a/orivon/node_modules/electron/dist/chrome-sandbox'
const refusing = { platform: 'linux', uid: 1000, ready: () => false, refused: () => true }

describe('the sandbox hint of a start from source', () => {
  it('gives the two commands when the system refuses a namespace and the helper is not set', () => {
    const hint = sandboxHint(HELPER, refusing)
    expect(hint).toContain(`sudo chown root:root ${HELPER}\n`)
    expect(hint).toContain(`sudo chmod 4755 ${HELPER}`)
  })

  it('says nothing where the sandbox can start', () => {
    expect(sandboxHint(HELPER, { ...refusing, ready: () => true })).toBeUndefined()
    expect(sandboxHint(HELPER, { ...refusing, refused: () => false })).toBeUndefined()
  })

  it('says nothing on another system, or to root, whose start fails for another reason', () => {
    expect(sandboxHint(HELPER, { ...refusing, platform: 'darwin' })).toBeUndefined()
    expect(sandboxHint(HELPER, { ...refusing, platform: 'win32' })).toBeUndefined()
    expect(sandboxHint(HELPER, { ...refusing, uid: 0 })).toBeUndefined()
  })

  it('does not ask for a namespace once the helper is set', () => {
    let asked = 0
    sandboxHint(HELPER, { ...refusing, ready: () => true, refused: () => { asked += 1; return true } })
    expect(asked).toBe(0)
  })

  it('quotes a path the shell would split or expand', () => {
    expect(sandboxHint("/home/a b/it's/chrome-sandbox", refusing)).toContain("sudo chmod 4755 '/home/a b/it'\\''s/chrome-sandbox'")
  })

  it('is printed by npm start, right before the browser', () => {
    const { scripts } = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(scripts['start']).toMatch(/node scripts\/run\/sandbox-helper\.mjs && electron-vite preview\b/)
  })
})
