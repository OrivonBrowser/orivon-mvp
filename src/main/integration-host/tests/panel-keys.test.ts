import { describe, expect, it } from 'vitest'
import { panelKeyRule } from '../panel-keys.js'

const key = (name: string, extra: object = {}): Parameters<typeof panelKeyRule>[0] => ({ type: 'keyDown', key: name, ...extra })

describe('what a key typed in an Account\'s panel means to the browser', () => {
  it('keeps Tab and Shift+Tab inside the panel, whichever way they go', () => {
    expect(panelKeyRule(key('Tab'))).toEqual({ kind: 'tab', reverse: false })
    expect(panelKeyRule(key('Tab', { shift: true }))).toEqual({ kind: 'tab', reverse: true })
  })

  it('takes Escape as the way out of the panel', () => {
    expect(panelKeyRule(key('Escape'))).toEqual({ kind: 'leave' })
  })

  it('leaves every other key, a key coming up and a shortcut with a modifier to the panel and the browser', () => {
    expect(panelKeyRule(key('a'))).toEqual({ kind: 'pass' })
    expect(panelKeyRule(key('Enter'))).toEqual({ kind: 'pass' })
    expect(panelKeyRule({ type: 'keyUp', key: 'Tab' })).toEqual({ kind: 'pass' })
    for (const modifier of ['control', 'alt', 'meta']) {
      expect(panelKeyRule(key('Tab', { [modifier]: true }))).toEqual({ kind: 'tab', reverse: false })
      expect(panelKeyRule(key('Escape', { [modifier]: true }))).toEqual({ kind: 'pass' })
    }
  })
})
