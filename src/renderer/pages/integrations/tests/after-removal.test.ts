import { describe, expect, it } from 'vitest'
import { FOLDER_REMAINS_WORDS } from '../model.js'
import type { PageContext, Reply } from '../types.js'
import { afterRemoval } from '../views/sections/actions.js'

// Moving to the list hides the page's notice, so what the removal has to say is said after the move.
function removed (reply: Reply): string[] {
  const done: string[] = []
  const ctx = { navigate: (path: string) => { done.push(`navigate ${path}`) }, say: (words: string | null) => { done.push(`say ${String(words)}`) } } as unknown as PageContext
  afterRemoval(ctx, reply, '/list')
  return done
}

describe('the page after a removal from an integration\'s own page', () => {
  it('moves to the list and says there that the files folder is still on the computer', () => {
    expect(removed({ ok: true, folderRemains: true })).toEqual(['navigate /list', `say ${FOLDER_REMAINS_WORDS}`])
  })

  it('moves and says nothing more for a clean removal, and stays for a refused one', () => {
    expect(removed({ ok: true })).toEqual(['navigate /list'])
    expect(removed({ ok: false, reason: 'not-saved' })).toEqual([])
  })
})
