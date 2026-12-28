import { describe, expect, it } from 'vitest'
import { componentLaunchArgument, parseComponentLaunch } from '../component-launch.js'
import type { ComponentLaunch } from '../component-launch.js'

const LAUNCH: ComponentLaunch = {
  glue: 'https://calc.example/logic/calc.p2/calc.js',
  base: 'https://calc.example/logic/calc.p2/',
  egress: false,
  background: false,
  codes: { 'CALC_0_1@calc.example': ['add', 'multiply'] }
}

describe('what a component\'s host document is told when it starts', () => {
  it('reads back what main wrote into the arguments', () => {
    expect(parseComponentLaunch(['--no-sandbox', componentLaunchArgument(LAUNCH), '--other'])).toEqual(LAUNCH)
  })

  it('carries an offline run only when it is one, and reads nothing from an offline that is not a boolean', () => {
    const offline = { ...LAUNCH, offline: true }
    expect(parseComponentLaunch([componentLaunchArgument(offline)])).toEqual(offline)
    expect(parseComponentLaunch([componentLaunchArgument({ ...LAUNCH, offline: false })])).toEqual(LAUNCH)
    expect(parseComponentLaunch([`--orivon-integration-component=${JSON.stringify({ ...LAUNCH, offline: 'yes' })}`])).toBeUndefined()
  })

  it('carries the Background execution switch as it was written', () => {
    expect(parseComponentLaunch([componentLaunchArgument({ ...LAUNCH, background: true })])?.background).toBe(true)
    expect(parseComponentLaunch([componentLaunchArgument(LAUNCH)])?.background).toBe(false)
  })

  it('has no launch when there is no argument: a host that is not a component\'s', () => {
    expect(parseComponentLaunch(['--no-sandbox'])).toBeUndefined()
  })

  it.each([
    ['text that is not JSON', '--orivon-integration-component=not json'],
    ['a value that is not an object', '--orivon-integration-component=7'],
    ['no glue', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, glue: undefined })}`],
    ['an egress that is not a boolean', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, egress: 'yes' })}`],
    ['a background switch that is not a boolean', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, background: 'on' })}`],
    ['no background switch', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, background: undefined })}`],
    ['no codes', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: {} })}`],
    ['codes as a list', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: ['CALC'] })}`],
    ['a code with no functions', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: { CALC: [] } })}`],
    ['a function name that is not text', `--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: { CALC: [3] } })}`]
  ])('has no launch for %s, so a host that cannot read it serves nothing', (_name, argument) => {
    expect(parseComponentLaunch([argument])).toBeUndefined()
  })

  it('has no launch for more codes or functions than a component may answer', () => {
    const many = Object.fromEntries(Array.from({ length: 65 }, (_value, index) => [`C${String(index)}`, ['a']]))
    expect(parseComponentLaunch([`--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: many })}`])).toBeUndefined()
    const names = Array.from({ length: 65 }, (_value, index) => `f${String(index)}`)
    expect(parseComponentLaunch([`--orivon-integration-component=${JSON.stringify({ ...LAUNCH, codes: { C: names } })}`])).toBeUndefined()
  })
})
