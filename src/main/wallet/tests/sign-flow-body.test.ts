import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { bodyOf } from '../sign-flow.js'

const account = (panel: string | undefined, extra: Partial<IntegrationEntry> = {}): IntegrationEntry => ({
  type: 'account',
  origin: 'https://keys.eth',
  declaration: { type: 'account', id: 'keys', name: 'Keys', descriptors: [], ...(panel === undefined ? {} : { panel }) },
  ...extra
} as unknown as IntegrationEntry)

describe('the body of the sheet an Account signs on', () => {
  it('names the panel at the path its host serves it from, whether the manifest wrote it with a slash or without', () => {
    expect(bodyOf(account('panel.html'))).toEqual({ kind: 'integration', origin: 'https://keys.eth', path: '/panel.html' })
    expect(bodyOf(account('/ui/./panel.html'))).toEqual({ kind: 'integration', origin: 'https://keys.eth', path: '/ui/panel.html' })
  })

  it('is the shell\'s own for an Account with no panel, or no row', () => {
    expect(bodyOf(account(undefined))).toEqual({ kind: 'shell' })
    expect(bodyOf(undefined)).toEqual({ kind: 'shell' })
  })
})
