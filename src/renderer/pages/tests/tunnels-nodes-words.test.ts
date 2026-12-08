// The words of "Use tunnel to run network nodes" say what the switch governs and what it leaves alone: a website the person tunnels by itself keeps its names and its content on
// its own tunnel whatever the switch says, and is never served from a node that connects directly.

import { describe, expect, it } from 'vitest'
import { tunnels } from '../settings/sections/tunnels.js'
import type { Row } from '../settings/model.js'

const help = (): string => ((tunnels.rows.find((row: Row) => row.id === 'route-nodes') as Row).help ?? '')

describe('the words of the switch that runs the network nodes through the tunnel', () => {
  it('says that a website tunnelled by itself keeps its .eth names on its own tunnel, with the switch off or on', () => {
    expect(help()).toContain('A website you tunnel by itself is never served from a node that connects directly')
    expect(help()).toContain('its .eth names and the chains it reads are asked on its own tunnel')
    expect(help()).toContain('whatever this says')
  })

  it('names as seen by the networks only the .eth names of the sites opened without a tunnel of their own', () => {
    expect(help()).toContain('the .eth names of the sites you open without a tunnel of their own')
    expect(help()).not.toContain('the .eth names you open;')
  })

  it('never says a website tunnelled by itself is served from the nodes while the switch is off', () => {
    expect(help()).not.toContain('only while this is off')
  })
})
