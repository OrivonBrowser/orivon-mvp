import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { githubQuestion, readUpdateChoice, updateQuestion } from '../update-ask.js'

const SPACE = { kind: 'space', words: 'Orivon 1.2.0 needs about 0.9 GB of free disk space to update, and this disk has less.' } as const
const GITHUB = 'Download from GitHub'
const ENS = 'Download from latest.orivonstack.eth'

describe('the update question', () => {
  it('names the new version and the running one, offers the release page, the newest-release name and a way out, and asks nothing else', () => {
    const spec = updateQuestion('0.0.12', '0.0.11')
    expect(spec).toMatchObject({ kind: 'notice', title: 'Orivon 0.0.12 is available', message: 'You have 0.0.11.', buttons: [GITHUB, ENS, 'Not now'], cancelId: 2, guarded: [0, 1], focus: 'dialog' })
    expect(spec.detail).toBeUndefined()
  })

  it('takes no key press and guards every button that does something, since it appears while the person may be typing', () => {
    for (const handed of [undefined, SPACE]) {
      const spec = updateQuestion('0.0.12', '0.0.11', handed)
      const doing = spec.buttons.map((_, index) => index).filter((index) => index !== spec.cancelId)
      expect(spec.focus).toBe('dialog')
      expect(spec.guarded).toEqual(doing)
      expect(spec.guarded).not.toContain(spec.cancelId)
    }
  })

  it('keeps both download buttons guarded after the panel\'s cleaning, so a stray click opens neither page', () => {
    expect(normaliseSpec(updateQuestion('0.0.12', '0.0.11')).guarded).toEqual([0, 1])
  })

  it('says the space needed when that is why the version is the person\'s to install', () => {
    expect(updateQuestion('1.2.0', '1.0.0', SPACE)).toMatchObject({ buttons: [GITHUB, ENS, 'Not now'], cancelId: 2, detail: SPACE.words })
  })

  it('sends nobody to the files of a release Orivon\'s key has not signed, only to the site', () => {
    const spec = updateQuestion('1.2.0', '1.0.0', { kind: 'unsigned' })
    expect(spec).toMatchObject({
      message: 'Orivon\'s own key has not signed this release, so Orivon does not install it by itself. Check orivonstack.com before you download it.',
      buttons: ['Open orivonstack.com', 'Not now'],
      cancelId: 1,
      guarded: [0],
      focus: 'dialog'
    })
    expect(readUpdateChoice(0, { kind: 'unsigned' })).toBe('site')
    expect(readUpdateChoice(1, { kind: 'unsigned' })).toBe('later')
  })

  it('reads the button the person pressed, and a way out as later', () => {
    expect(readUpdateChoice(0)).toBe('github')
    expect(readUpdateChoice(1)).toBe('ens')
    expect(readUpdateChoice(2)).toBe('later')
    expect(readUpdateChoice(-1)).toBe('later')
  })

  it('survives the panel\'s cleaning with its words and buttons intact', () => {
    const cleaned = normaliseSpec(updateQuestion('0.0.12', '0.0.11'))
    expect(cleaned.title).toBe('Orivon 0.0.12 is available')
    expect(cleaned.buttons).toEqual([GITHUB, ENS, 'Not now'])
    expect(cleaned.cancelId).toBe(2)
  })
})

describe('the question about GitHub', () => {
  it('names the version and says the package is still only installed when Orivon signed it, guards the yes and focuses no button', () => {
    const spec = githubQuestion('0.3.0')
    expect(spec.title).toBe('Orivon 0.3.0 is out, but could not be fetched')
    expect(spec.message).toBe('Orivon gets its updates from latest.orivonstack.eth, which did not answer. It can get them from GitHub instead, now and whenever that happens. Either way an update is installed only when Orivon\'s own key signed it.')
    expect(spec).toMatchObject({ buttons: ['Update from GitHub', 'Not now'], cancelId: 1, guarded: [0], focus: 'dialog' })
  })
})
