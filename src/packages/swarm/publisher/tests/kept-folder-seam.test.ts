import { describe, expect, it } from 'vitest'
import { call, CID, kit, SITE } from '../../main/publishing/tests/kit.js'
import { NOT_KEPT_WORDS, readNoKeptFolder } from '../kept-folder.js'
import type { ReadKeptFolder } from '../kept-folder.js'

describe('the seam to the folder a site keeps', () => {
  it('answers "not readable", in words that say why, for every address until something that can read is handed in', async () => {
    for (const address of [CID, 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq', '', 'not an address']) {
      const answer = await readNoKeptFolder(address, call())
      expect(answer).toEqual({ ok: false, words: NOT_KEPT_WORDS })
    }
    expect(NOT_KEPT_WORDS).toMatch(/cannot read the folder this site keeps/)
    expect(NOT_KEPT_WORDS).toMatch(/nothing was uploaded/)
  })

  it('ends an upload with those words and sends nothing, asks nobody and spends no job when the seam cannot read the folder', async () => {
    const k = kit()
    k.reader = readNoKeptFolder
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NOT_KEPT_WORDS })
    expect(k.node.uploads).toEqual([])
    expect(k.asked).toEqual([])
    expect(k.checked).toEqual([])
    expect(k.jobs.view()).toEqual([])
  })

  it('is asked for the address the caller named, once, with the call it came from, before the check or the sheet', async () => {
    const k = kit()
    const seen: Array<{ address: string, caller: string }> = []
    const reader: ReadKeptFolder = async (address, from) => {
      seen.push({ address, caller: from.caller })
      expect(k.checked).toEqual([])
      expect(k.asked).toEqual([])
      return { ok: false, words: 'This folder cannot be read just now.' }
    }
    k.reader = reader
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: 'This folder cannot be read just now.' })
    expect(seen).toEqual([{ address: CID, caller: SITE }])
  })

  it('is not asked for a content id the caller does not keep: ownership is decided before the seam is reached', async () => {
    const k = kit()
    let asked = 0
    k.reader = async () => { asked += 1; return { ok: false, words: 'x' } }
    k.kept = new Set()
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'invalid' })
    expect(asked).toBe(0)
  })
})
