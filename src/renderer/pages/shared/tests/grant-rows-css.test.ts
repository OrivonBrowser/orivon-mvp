import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const declared = (css: string): Set<string> => new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1] as string))
const used = (css: string): string[] => [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1] as string)

const rows = read('../grant-rows.css')
const switchCss = read('../switch.css')
const tokens = declared(read('../tokens.css'))
const popup = declared(read('../../../site-info/style.css'))
const integrationPage = declared(read('../../integrations/style.css'))

describe('the stylesheets of the rows the popup and an integration\'s page share', () => {
  it('read only names both surfaces define, so one rule serves both and neither forks it', () => {
    const names = [...used(rows), ...used(switchCss)]
    expect(names.length).toBeGreaterThan(20)
    const missing = (surface: Set<string>): string[] => [...new Set(names)].filter((name) => !tokens.has(name) && !surface.has(name))
    expect(missing(popup)).toEqual([])
    expect(missing(integrationPage)).toEqual([])
  })

  it('carry no colour literal of their own', () => {
    expect([...rows.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g), ...switchCss.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)].map((match) => match[0])).toEqual([])
  })

  it('scope a row to a list, so a page that draws its own rows with the same class is not restyled', () => {
    const selectors = [...rows.matchAll(/^([^{}@]+)\{/gm)].map((match) => (match[1] as string).trim()).filter((selector) => /(^|[ ,>])\.row(\.|\b)(?!-)/.test(selector))
    expect(selectors.length).toBeGreaterThan(0)
    expect(selectors.filter((selector) => !selector.startsWith('.row-list'))).toEqual([])
  })

  it('load the switch from its own sheet, which the networks popup shares', () => {
    expect(rows).toContain("@import './switch.css';")
    expect(read('../../../networks/style.css')).toContain("@import '../pages/shared/switch.css';")
  })
})
