import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { DELIBERATE_INPUT, TabInteraction, pressesAtPage, watchPresses } from '../tab-interaction.js'
import type { InputTab } from '../tab-interaction.js'

/** A tab that emits what Electron does for a keystroke: the key is named by `before-input-event` first, and `input-event` follows with the modifiers only. */
class FakeTab extends EventEmitter implements InputTab {
  input (type: string, key: { key?: string, modifiers?: string[] } = {}): void {
    const modifiers = key.modifiers ?? []
    const held = (name: string): boolean => modifiers.some((modifier) => modifier.toLowerCase() === name)
    if (key.key !== undefined) this.emit('before-input-event', {}, { type: 'keyDown', key: key.key, control: held('control') || held('ctrl'), alt: held('alt'), meta: held('meta') || held('command') || held('cmd') })
    this.emit('input-event', {}, { type, modifiers })
  }
}

function rig () {
  let now = 1000
  const interaction = new TabInteraction<FakeTab>(() => now)
  const tab = new FakeTab()
  interaction.watch(tab)
  return { interaction, tab, advance: (ms: number) => { now += ms } }
}

describe('TabInteraction', () => {
  it('knows nothing about a tab it was never told of', () => {
    expect(new TabInteraction<FakeTab>().read(new FakeTab())).toEqual({ at: null, consumed: false })
  })

  it.each([...DELIBERATE_INPUT])('records %s as the person\'s own input', (type) => {
    const { interaction, tab } = rig()
    tab.input(type)
    expect(interaction.read(tab)).toEqual({ at: 1000, consumed: false })
  })

  it.each(['mouseMove', 'mouseUp', 'mouseWheel', 'keyUp', 'char', 'gestureScrollUpdate', 'touchStart', 'touchMove', 'touchCancel', 'pointerDown', 'pointerMove'])('does not count %s', (type) => {
    const { interaction, tab } = rig()
    tab.input(type)
    expect(interaction.read(tab).at).toBeNull()
  })

  it('counts a touch when it is lifted, as Chromium does, and not when it only starts', () => {
    const { interaction, tab, advance } = rig()
    tab.input('touchStart')
    expect(interaction.read(tab).at).toBeNull()
    advance(30)
    tab.input('touchEnd')
    expect(interaction.read(tab).at).toBe(1030)
  })

  it.each(['Escape', 'Esc', 'escape', 'Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'F1', 'F5', 'F11', 'F12', 'F24'])('does not count the key %s, which presses nothing at the page', (key) => {
    for (const type of ['rawKeyDown', 'keyDown']) {
      const { interaction, tab } = rig()
      tab.input(type, { key })
      expect(interaction.read(tab).at, `${type} ${key}`).toBeNull()
    }
  })

  it.each(['A', 'a', 'Enter', 'Space', 'Tab', 'Backspace', 'ArrowDown', '5', 'Delete', 'F25'])('counts the key %s', (key) => {
    const { interaction, tab } = rig()
    tab.input('rawKeyDown', { key })
    expect(interaction.read(tab).at).toBe(1000)
  })

  it('does not count a key held with Control, Alt or Meta, which is a shortcut of the browser or the system, and counts one held with Shift', () => {
    for (const modifier of ['control', 'ctrl', 'alt', 'meta', 'command', 'cmd', 'Control']) {
      const { interaction, tab } = rig()
      tab.input('rawKeyDown', { key: 'L', modifiers: [modifier] })
      expect(interaction.read(tab).at, modifier).toBeNull()
    }
    const { interaction, tab } = rig()
    tab.input('rawKeyDown', { key: 'A', modifiers: ['shift'] })
    expect(interaction.read(tab).at).toBe(1000)
  })

  it('holds a shortcut off even when only the input event named its modifiers', () => {
    const { interaction, tab } = rig()
    tab.emit('input-event', {}, { type: 'rawKeyDown', modifiers: ['control'] })
    expect(interaction.read(tab).at).toBeNull()
  })

  it('counts a key that only the input event reported, as one nothing named: nothing says it presses nothing', () => {
    const { interaction, tab } = rig()
    tab.emit('input-event', {}, { type: 'rawKeyDown', modifiers: [] })
    expect(interaction.read(tab).at).toBe(1000)
  })

  it('does not let the name of a key that never reached the page decide the next keystroke, nor one that came long after it', () => {
    const { interaction, tab, advance } = rig()
    tab.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' })
    advance(500)
    tab.emit('input-event', {}, { type: 'rawKeyDown', modifiers: [] })
    expect(interaction.read(tab).at, 'the Escape was swallowed by the browser; this keystroke is another').toBe(1500)
    advance(10)
    tab.input('rawKeyDown', { key: 'Escape' })
    advance(10)
    tab.input('rawKeyDown', { key: 'a' })
    expect(interaction.read(tab).at, 'each keystroke is read by the key it named').toBe(1520)
  })

  it('names a key as a press unless it is one of the keys that press nothing or is held with a shortcut modifier', () => {
    expect(pressesAtPage({ type: 'keyDown', key: 'a' })).toBe(true)
    expect(pressesAtPage({ type: 'keyDown', key: 'a', control: true })).toBe(false)
    expect(pressesAtPage({ type: 'keyDown', key: 'F5' })).toBe(false)
  })

  it('reads the presses of any webContents-shaped source, as the side panel does of an extension page', () => {
    const tab = new FakeTab()
    const presses: string[] = []
    watchPresses(tab, () => 1000, () => { presses.push('press') })
    tab.input('mouseDown')
    tab.input('rawKeyDown', { key: 'Escape' })
    tab.input('rawKeyDown', { key: 'a' })
    expect(presses).toEqual(['press', 'press'])
  })

  it('leaves a click alone whichever modifiers it carries: a click with Control held is still a click', () => {
    const { interaction, tab } = rig()
    tab.input('mouseDown', { modifiers: ['control', 'leftbuttondown'] })
    expect(interaction.read(tab).at).toBe(1000)
  })

  it('keeps the press an Escape came after, and an Escape does not give a spent press back as a fresh one', () => {
    const { interaction, tab, advance } = rig()
    tab.input('mouseDown')
    advance(100)
    tab.input('rawKeyDown', { key: 'Escape' })
    expect(interaction.read(tab)).toEqual({ at: 1000, consumed: false })
    interaction.consume(tab)
    advance(100)
    tab.input('rawKeyDown', { key: 'Escape' })
    expect(interaction.read(tab)).toEqual({ at: 1000, consumed: true })
  })

  it('spends an input once, and a new one is fresh again', () => {
    const { interaction, tab, advance } = rig()
    tab.input('mouseDown')
    interaction.consume(tab)
    expect(interaction.read(tab)).toEqual({ at: 1000, consumed: true })
    advance(50)
    tab.input('rawKeyDown')
    expect(interaction.read(tab)).toEqual({ at: 1050, consumed: false })
  })

  it('gives a spent input back to the click it was spent on, and to no other', () => {
    const { interaction, tab, advance } = rig()
    tab.input('mouseDown')
    const giveBack = interaction.consume(tab)
    giveBack()
    expect(interaction.read(tab)).toEqual({ at: 1000, consumed: false })
    const second = interaction.consume(tab)
    advance(10)
    tab.input('mouseDown')
    interaction.consume(tab)
    second()
    expect(interaction.read(tab), 'a click made since is spent by whoever spent it').toEqual({ at: 1010, consumed: true })
  })

  it('gives nothing back for an input that was already spent, after a new document committed, or when asked twice', () => {
    const { interaction, tab } = rig()
    tab.input('mouseDown')
    interaction.consume(tab)
    interaction.consume(tab)()
    expect(interaction.read(tab).consumed, 'the second spend had nothing to give back').toBe(true)
    const once = interaction.consume(tab)
    tab.emit('did-navigate')
    tab.input('keyDown')
    once()
    expect(interaction.read(tab).consumed).toBe(false)
    const again = interaction.consume(tab)
    again()
    again()
    interaction.consume(tab)
    again()
    expect(interaction.read(tab).consumed, 'a spend given back once is not given back again over a later one').toBe(true)
  })

  it('forgets the input when a new document commits, and not for a change of address inside one', () => {
    const { interaction, tab } = rig()
    tab.input('mouseDown')
    tab.emit('did-navigate-in-page')
    expect(interaction.read(tab).at).toBe(1000)
    tab.emit('did-navigate')
    expect(interaction.read(tab)).toEqual({ at: null, consumed: false })
  })

  it('listens once however many times it is asked to watch', () => {
    const { interaction, tab } = rig()
    interaction.watch(tab)
    interaction.watch(tab)
    expect(tab.listenerCount('input-event')).toBe(1)
    expect(tab.listenerCount('did-navigate')).toBe(1)
  })

  it('keeps each tab apart', () => {
    const { interaction, tab } = rig()
    const other = new FakeTab()
    interaction.watch(other)
    tab.input('mouseDown')
    expect(interaction.read(other).at).toBeNull()
  })

  it('has nothing to consume for a tab it does not watch', () => {
    const interaction = new TabInteraction<FakeTab>()
    expect(() => { interaction.consume(new FakeTab()) }).not.toThrow()
  })
})
