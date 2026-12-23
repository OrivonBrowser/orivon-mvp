import { describe, expect, it } from 'vitest'
import { tunnels } from '../settings/sections/tunnels.js'

const helpOf = (id: string): string => String(tunnels.rows.find((row) => row.id === id)?.help)

describe('what the tunnel settings say of the AI models', () => {
  it('names them among what the nodes switch decides, and says that Claude Code takes no tunnel', () => {
    expect(helpOf('route-everywhere')).toContain('so do your AI models to the services behind them')
    expect(helpOf('route-everywhere')).toContain('Claude Code never does.')
    expect(helpOf('route-nodes')).toContain('off, checking a key, signing in and asking a service for its models go out directly')
    expect(helpOf('route-nodes')).toContain('Claude Code always connects directly.')
  })
})
