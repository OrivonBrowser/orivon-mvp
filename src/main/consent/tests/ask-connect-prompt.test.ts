import { beforeEach, describe, expect, it, vi } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'

// The question for one address is asked through askQuestion, which imports 'electron' at module scope, so it is replaced here. This suite
// confirms the plumbing (what the panel is shown, the button read as an answer, a manifest that cannot be read fails closed); the wording of a
// grant is grant-prompt-render.test.ts's own job.

const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation: () => () => {} }))

const { ASKED_AT_USE_LINE, createConnectPrompt } = await import('../ask-connect-prompt.js')

const PRINCIPAL = 'integration:https://offer.example#node'
const manifest = manifestWith({ net: { tcp: { connect: ['*:*'], askConnect: true } } })

const specOf = (): { message: string, detail: string, risk: string, buttons: string[], doublePress?: number[], warning: boolean } => askQuestion.mock.calls[0]?.[1]

describe('the question about one address of an integration', () => {
  beforeEach(() => { askQuestion.mockReset() })

  it('says the address is on the home network, that the integration is asking while it runs, and asks for a double press', async () => {
    askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    const consent = createConnectPrompt(stubBroker([], { manifest: async () => manifest }))

    expect(await consent(PRINCIPAL, '192.168.1.5:1633')).toBe(true)

    const spec = specOf()
    expect(spec.message).toContain('192.168.1.5')
    expect(spec.warning).toBe(true)
    expect(spec.detail).toContain('192.168.1.5 is a computer on your local network')
    expect(spec.detail).toContain(ASKED_AT_USE_LINE)
    expect(spec.detail.split('\n').at(-1)).toContain('offer.example')
    expect(spec.risk).toBe('high')
    expect(spec.doublePress).toEqual([0])
    expect(spec.buttons).toEqual(['Allow', 'Deny'])
  })

  it('draws in the tab in front: it names no tab of its own', async () => {
    askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    await createConnectPrompt(stubBroker([], { manifest: async () => manifest }))(PRINCIPAL, '192.168.1.5:1633')
    expect(askQuestion.mock.calls[0]?.[0]).toEqual({ contents: undefined })
  })

  it('reports a pressed Deny as denied and any other way out as no answer', async () => {
    const consent = createConnectPrompt(stubBroker([], { manifest: async () => manifest }))
    askQuestion.mockResolvedValueOnce({ response: 1, checkboxChecked: false, clicked: true })
    expect(await consent(PRINCIPAL, '192.168.1.5:1633')).toBe('denied')
    askQuestion.mockResolvedValueOnce({ response: 1, checkboxChecked: false })
    expect(await consent(PRINCIPAL, '192.168.1.5:1633')).toBe(false)
  })

  it('fails closed, drawing nothing, for a principal that is no integration\'s and for a manifest that cannot be read', async () => {
    expect(await createConnectPrompt(stubBroker([], { manifest: async () => manifest }))('https://site.example', '192.168.1.5:1633')).toBe(false)
    expect(await createConnectPrompt(stubBroker([], { manifest: async () => { throw new Error('no manifest') } }))(PRINCIPAL, '192.168.1.5:1633')).toBe(false)
    expect(askQuestion).not.toHaveBeenCalled()
  })
})
