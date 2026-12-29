import { describe, expect, it, vi } from 'vitest'
import { newTabUpdate, updatePillOf } from '../update-pill.js'
import type { UpdatePillSettings } from '../update-pill.js'
import type { UpdateNotice, UpdateOffer } from '../update-notice.js'

const OFFER: UpdateOffer = { current: '0.0.11', latest: 'v0.0.12', url: 'https://example.invalid/', pending: true }

describe('what the update button shows', () => {
  it('names both versions without the tag\'s v, whether or not the person was told', () => {
    expect(updatePillOf(OFFER, true, false)).toEqual({ latest: '0.0.12', current: '0.0.11' })
    expect(updatePillOf({ ...OFFER, pending: false }, true, false)).toEqual({ latest: '0.0.12', current: '0.0.11' })
    expect(updatePillOf({ ...OFFER, latest: '0.0.12' }, true, false)).toEqual({ latest: '0.0.12', current: '0.0.11' })
  })

  it('shows nothing with no release on offer', () => {
    expect(updatePillOf(null, true, false)).toBeNull()
  })

  it('shows nothing while the person has switched the look off', () => {
    expect(updatePillOf(OFFER, false, false)).toBeNull()
  })

  it('shows nothing in a kiosk, which is told through Settings only', () => {
    expect(updatePillOf(OFFER, true, true)).toBeNull()
  })
})

function setup (init: { offer?: UpdateOffer | null, checkOn?: boolean, kiosk?: boolean } = {}) {
  let offer: UpdateOffer | null = 'offer' in init ? init.offer ?? null : OFFER
  let checkOn = init.checkOn ?? true
  let noticeListener: (offer: UpdateOffer | null) => void = () => {}
  let settingListener: (change: { key: string }) => void = () => {}
  const stopNotice = vi.fn()
  const stopSetting = vi.fn()
  const askAgain = vi.fn(async () => {})
  const notice: Pick<UpdateNotice, 'offer' | 'onChange' | 'askAgain'> = {
    offer: () => offer,
    onChange: (listener) => { noticeListener = listener; return stopNotice },
    askAgain
  }
  const settings: UpdatePillSettings = {
    get: () => checkOn,
    onChange: (listener) => { settingListener = listener; return stopSetting }
  }
  return {
    update: newTabUpdate(notice, settings, init.kiosk ?? false),
    askAgain,
    stopNotice,
    stopSetting,
    offerIs: (next: UpdateOffer | null): void => { offer = next; noticeListener(next) },
    checkIs: (next: boolean): void => { checkOn = next; settingListener({ key: 'updates.check' }) },
    settingChanged: (key: string): void => { settingListener({ key }) }
  }
}

describe('the update button\'s source', () => {
  it('answers what is shown now', () => {
    expect(setup().update.shown()).toEqual({ latest: '0.0.12', current: '0.0.11' })
    expect(setup({ offer: null }).update.shown()).toBeNull()
    expect(setup({ kiosk: true }).update.shown()).toBeNull()
  })

  it('tells its listener when a release is found, and when the running version catches up', () => {
    const s = setup({ offer: null })
    const heard = vi.fn()
    s.update.onChange(heard)
    s.offerIs(OFFER)
    expect(heard).toHaveBeenCalledTimes(1)
    s.offerIs(null)
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('stays quiet when the release only went from not told to told, which the button does not show', () => {
    const s = setup()
    const heard = vi.fn()
    s.update.onChange(heard)
    s.offerIs({ ...OFFER, pending: false })
    expect(heard).not.toHaveBeenCalled()
  })

  it('tells its listener when the look is switched off and on, and for no other setting', () => {
    const s = setup()
    const heard = vi.fn()
    s.update.onChange(heard)
    s.settingChanged('appearance.theme')
    expect(heard).not.toHaveBeenCalled()
    s.checkIs(false)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(s.update.shown()).toBeNull()
    s.checkIs(true)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(s.update.shown()).toEqual({ latest: '0.0.12', current: '0.0.11' })
  })

  it('stops both subscriptions when asked', () => {
    const s = setup()
    s.update.onChange(() => {})()
    expect(s.stopNotice).toHaveBeenCalledTimes(1)
    expect(s.stopSetting).toHaveBeenCalledTimes(1)
  })

  it('asks the notice again on a press, without waiting for the answer', () => {
    const s = setup()
    expect(s.update.ask(() => {})).toBeUndefined()
    expect(s.askAgain).toHaveBeenCalledTimes(1)
  })
})

describe('the button with the automatic update', () => {
  const autoWith = (state: 'idle' | 'ready' | 'downloading', holds: boolean) => ({
    current: '0.0.11',
    view: () => ({ state, words: '', ...(state === 'idle' ? {} : { version: '0.0.12' }) }),
    holdsNow: () => holds,
    onChange: () => () => {},
    restartNow: vi.fn(),
    othersOpen: () => false,
    askGithubAgain: vi.fn(async () => {})
  })

  it('is absent while the release is being fetched, reads ready once it is, with or without an offer, never in a kiosk', () => {
    expect(updatePillOf(OFFER, true, false, autoWith('downloading', true))).toBeNull()
    expect(updatePillOf(null, false, false, autoWith('ready', true))).toEqual({ latest: '0.0.12', current: '0.0.11', ready: true })
    expect(updatePillOf(OFFER, true, true, autoWith('ready', true))).toBeNull()
    expect(updatePillOf(OFFER, true, false, autoWith('idle', false))).toEqual({ latest: '0.0.12', current: '0.0.11' })
  })

  it('restarts on a press when ready, and asks otherwise', () => {
    const askAgain = vi.fn(async () => {})
    const notice = { offer: () => OFFER, onChange: () => () => {}, askAgain }
    const settings: UpdatePillSettings = { get: () => true, onChange: () => () => {} }
    const ready = autoWith('ready', true)
    newTabUpdate(notice, settings, false, ready).ask(() => {})
    expect(ready.restartNow).toHaveBeenCalledTimes(1)
    expect(askAgain).not.toHaveBeenCalled()
    newTabUpdate(notice, settings, false, autoWith('idle', false)).ask(() => {})
    expect(askAgain).toHaveBeenCalledTimes(1)
  })
})

describe('the button while another window of this install is open', () => {
  it('opens Settings instead of restarting, reading the fact at the press', () => {
    let others = false
    const restartNow = vi.fn()
    const openAbout = vi.fn()
    const auto = {
      current: '0.0.11',
      view: () => ({ state: 'ready' as const, version: '0.0.12', words: '', ...(others ? { waiting: true as const } : {}) }),
      holdsNow: () => true,
      onChange: () => () => {},
      restartNow,
      othersOpen: () => others,
      askGithubAgain: async () => {}
    }
    const notice = { offer: () => null, onChange: () => () => {}, askAgain: async () => {} }
    const update = newTabUpdate(notice, { get: () => true, onChange: () => () => {} }, false, auto)
    expect(update.shown()).toEqual({ latest: '0.0.12', current: '0.0.11', ready: true })
    others = true
    expect(update.shown()).toEqual({ latest: '0.0.12', current: '0.0.11', ready: true, waiting: true })
    update.ask(openAbout)
    expect(openAbout).toHaveBeenCalledTimes(1)
    expect(restartNow).not.toHaveBeenCalled()
    others = false
    update.ask(openAbout)
    expect(restartNow).toHaveBeenCalledTimes(1)
  })
})

describe('the button for a version that could not be fetched', () => {
  const askGithubAgain = vi.fn(async () => {})
  const auto = {
    current: '0.0.11',
    view: () => ({ state: 'failed' as const, version: '0.0.12', words: 'w', notFetched: true as const }),
    holdsNow: () => true,
    onChange: () => () => {},
    restartNow: vi.fn(),
    othersOpen: () => false,
    askGithubAgain
  }

  it('is drawn though the download question stays quiet, and a press asks about GitHub and nothing else', () => {
    const askAgain = vi.fn(async () => {})
    const update = newTabUpdate({ offer: () => OFFER, onChange: () => () => {}, askAgain }, { get: () => true, onChange: () => () => {} }, false, auto)
    expect(update.shown()).toEqual({ latest: '0.0.12', current: '0.0.11', notFetched: true })
    update.ask(() => {})
    expect(askGithubAgain).toHaveBeenCalledTimes(1)
    expect(askAgain).not.toHaveBeenCalled()
    expect(auto.restartNow).not.toHaveBeenCalled()
  })

  it('is not drawn in a kiosk', () => {
    expect(updatePillOf(OFFER, true, true, auto)).toBeNull()
  })
})
