import { describe, expect, it, vi } from 'vitest'
import { FOLDER_REMAINS_WORDS, KEPT_REMAINS_WORDS, refusalWords } from '../model.js'
import type { PageContext, Reply } from '../types.js'
import { command } from '../views/command.js'

// What the page says after a change it asked main for: nothing for a change that was made, the way out for a refusal, and, for a removal that left the integration's files folder behind, that it is there.
async function asked (reply: Reply | undefined): Promise<{ readonly said: Array<string | null>, readonly refreshed: number, readonly answer: Reply }> {
  const said: Array<string | null> = []
  let refreshed = 0
  const ctx = { request: vi.fn(async () => reply), say: (words: string | null) => { said.push(words) }, refresh: () => { refreshed += 1 } } as unknown as PageContext
  const answer = await new Promise<Reply>((resolve) => { command(ctx, 'remove', { id: 'https://site.example#mine' }, resolve) })
  return { said, refreshed, answer }
}

describe('what the page says after a change', () => {
  it('says nothing for a change that was made', async () => {
    expect(await asked({ ok: true })).toMatchObject({ said: [null], refreshed: 1 })
  })

  it('says the integration was removed but its files folder could not be deleted, and reads the registry again', async () => {
    expect(await asked({ ok: true, folderRemains: true })).toMatchObject({ said: [FOLDER_REMAINS_WORDS], refreshed: 1 })
    expect(FOLDER_REMAINS_WORDS).toBe('The integration was removed, but its files folder on this computer could not be deleted.')
  })

  it('says the integration was removed but what its code kept may still be there, and how to clear it', async () => {
    expect(await asked({ ok: true, keptFilesRemain: true })).toMatchObject({ said: [KEPT_REMAINS_WORDS], refreshed: 1 })
    expect(KEPT_REMAINS_WORDS).toContain('Clearing Cached files under Privacy')
    expect((await asked({ ok: true, keptFilesRemain: true, folderRemains: true })).said).toEqual([`${KEPT_REMAINS_WORDS} ${FOLDER_REMAINS_WORDS}`])
  })

  it('puts a refusal in words', async () => {
    expect((await asked({ ok: false, reason: 'not-saved' })).said).toEqual([refusalWords('not-saved')])
  })

  it('takes no answer as an invalid request', async () => {
    expect((await asked(undefined)).said).toEqual([refusalWords('invalid-request')])
  })
})
