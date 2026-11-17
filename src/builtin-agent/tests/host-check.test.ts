import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import type { CodeHandle } from '../../contracts/index.js'
import { CHECK_INSTRUCTIONS } from '../answer.js'
import type { ModelHandle } from '../answer.js'
import { createCodeAccess } from '../codes/access.js'
import { idbCountStorage, openCodeCounter } from '../codes/counts.js'
import { SITE, inFolder, workspace } from '../codes/tests/site-support.js'
import { createAgentHost } from '../host-core.js'
import { openConversationStore } from '../store.js'
import { openModel, settled } from './fake-model.js'

const PICTURE = Uint8Array.from({ length: 3000 }, (_, at) => at % 251)
const usage = { inputTokens: 10, outputTokens: 5 }

const LOOKED = { status: 'loaded', title: 'Garden notes', errors: [], console: [], loads: [], omitted: 0, text: 'Garden notes', textCut: false, screenshot: PICTURE, mediaType: 'image/png', width: 1280, height: 800, cut: false }

/** The host of a task whose model lists `listed` as the models the browser holds (nothing: it cannot be asked), and whose browser can look at a folder. */
async function begin (listed: unknown, looks: { count: number }) {
  const store = await openConversationStore(new IDBFactory())
  const model = openModel()
  const handle: ModelHandle = listed === undefined ? model.handle : { ...model.handle, models: async () => listed }
  const code = Object.freeze({ code: 'IPFS_0_2', previewInspectFolder: async () => { looks.count++; return LOOKED } }) as unknown as CodeHandle
  const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
  const files = await workspace(inFolder('site/dist', SITE))
  const access = createCodeAccess({ use: async (codes) => codes.map((each) => each === 'IPFS_0_2' ? code : null), plan: async () => {} }, counter, undefined, files)
  let clock = 1000
  let ids = 0
  const host = createAgentHost({ store, model: async () => handle, post: () => {}, now: () => ++clock, newId: () => `id${String(++ids)}`, codes: access })
  return { store, model, host }
}

const entry = (images: boolean) => [{ id: 'a', name: 'A', contextTokens: 100_000, outputTokens: 1000, tools: true, images }]

describe('the hidden page of the built-in agent with the tool that looks at a site', () => {
  it('offers the tool and tells the model to check a site after a build, in place of the calls of the code that look at one', async () => {
    const { model, host } = await begin(entry(true), { count: 0 })
    const sending = host.handle({ type: 'send', id: null, text: 'make me a garden site' })
    await settled()
    const asked = model.requests[0]
    expect(asked?.tools?.map((tool) => tool.name)).toEqual(['check_site', 'plan'])
    expect(asked?.instructions).toContain(CHECK_INSTRUCTIONS)
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  for (const [words, listed, shown] of [['reads pictures', entry(true), ['text', 'image']], ['does not', entry(false), ['text']], ['cannot be asked what it reads', undefined, ['text']]] as const) {
    it(`hands the model the picture of a check as an image part when the model ${words}, and keeps no byte of it in the record`, async () => {
      const looks = { count: 0 }
      const { store, model, host } = await begin(listed, looks)
      const sending = host.handle({ type: 'send', id: null, text: 'make me a garden site' })
      await settled()
      model.push({ type: 'toolCall', id: 'c1', name: 'check_site', arguments: JSON.stringify({ folder: 'site/dist' }) })
      model.finish({ stopReason: 'tool', usage })
      await settled()
      expect(looks.count).toBe(1)
      const result = model.requests[1]?.input.at(-1)
      expect(result?.role).toBe('tool')
      expect(result?.parts.map((part) => part.type)).toEqual(shown)
      const text = result?.parts[0]
      expect(text?.type === 'text' ? text.text : '').toContain('Looked at site/dist running')
      if (shown.length === 1) expect(text?.type === 'text' ? text.text : '').toContain('could not be shown to this model')
      model.finish({ stopReason: 'end', usage })
      await sending
      const kept = JSON.stringify(await store.get('id1'))
      expect(kept).toContain('checked: loaded, no problems')
      expect(kept).not.toContain(Buffer.from(PICTURE).toString('base64').slice(0, 40))
    })
  }
})
