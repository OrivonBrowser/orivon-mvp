import { describe, expect, it } from 'vitest'
import { readUpdate, updateLabel, updateWords } from '../update-model.js'

describe('readUpdate', () => {
  it('reads the two versions main answers', () => {
    expect(readUpdate({ latest: '0.0.12', current: '0.0.11' })).toEqual({ latest: '0.0.12', current: '0.0.11' })
    expect(readUpdate({ latest: '1.2.3-rc.1', current: '1.2.2' })).toEqual({ latest: '1.2.3-rc.1', current: '1.2.2' })
  })

  it.each([
    undefined, null, 'update', 4, {}, { latest: '0.0.12' }, { current: '0.0.11' },
    { latest: 12, current: '0.0.11' },
    { latest: 'v0.0.12', current: '0.0.11' },
    { latest: '0.0.12', current: '' },
    { latest: '<b>1.0.0</b>', current: '0.0.11' },
    { latest: '0.0.12', current: '0.0.11 now' }
  ])('shows no button for an answer that is not two versions: %j', (answer) => {
    expect(readUpdate(answer)).toBeNull()
  })
})

describe('updateLabel', () => {
  it('names the release and the running version', () => {
    expect(updateLabel({ latest: '0.0.12', current: '0.0.11' })).toBe('Orivon 0.0.12 is available. You have 0.0.11.')
  })
})

describe('an update that is ready', () => {
  it('reads so, and the words say a restart or a close installs it', () => {
    const ready = readUpdate({ latest: '0.3.0', current: '0.2.2', ready: true })
    expect(ready).toEqual({ latest: '0.3.0', current: '0.2.2', ready: true })
    expect(updateWords(ready!)).toBe('Restart to update')
    expect(updateLabel(ready!)).toBe('Orivon 0.3.0 is ready. It is installed when you close the browser, or now if you restart.')
    expect(updateWords({ latest: '0.3.0', current: '0.2.2' })).toBe('Update Orivon')
  })
})

describe('an update that is ready while another window is open', () => {
  it('says it waits for every window', () => {
    const waiting = readUpdate({ latest: '0.3.0', current: '0.2.2', ready: true, waiting: true })
    expect(waiting).toEqual({ latest: '0.3.0', current: '0.2.2', ready: true, waiting: true })
    expect(updateWords(waiting!)).toBe('Restart to update')
    expect(updateLabel(waiting!)).toBe('Orivon 0.3.0 is ready. It is installed when every Orivon window is closed, those of other profiles and private windows too.')
  })
})

describe('a version that could not be fetched', () => {
  it('keeps the button\'s words and says why in its tooltip', () => {
    const update = readUpdate({ latest: '0.3.0', current: '0.2.2', notFetched: true })
    expect(update).toEqual({ latest: '0.3.0', current: '0.2.2', notFetched: true })
    expect(updateWords(update!)).toBe('Update Orivon')
    expect(updateLabel(update!)).toBe('Orivon 0.3.0 is out, but could not be fetched from latest.orivonstack.eth.')
  })
})
