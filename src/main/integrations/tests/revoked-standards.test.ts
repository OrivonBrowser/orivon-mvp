import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { CodeInstaller } from '../../../broker/policy/standard-code.js'
import { createIntegrationsService } from '../integrations-service.js'
import { uninstallRevokedStandards } from '../revoked-standards.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { ORIGIN, OTHER_ORIGIN, installed, profile } from './support.js'

const standard = (code: string): Integration => ({ type: 'standard', id: 'std', name: 'STD', code, module: 'std.json', hash: 'ee'.repeat(32) })

function rig (...declarations: Array<{ declaration: Integration, origin: string }>) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  for (const { declaration, origin } of declarations) service.install(installed(declaration, 'standard', origin))
  const removed: Array<{ code: string, installer: CodeInstaller }> = []
  const registry = { uninstall: (code: string, installer: CodeInstaller): boolean => { removed.push({ code, installer }); return true } }
  return { service, removed, registry }
}

describe('the standards Orivon turned off', () => {
  it('leave the live registry, each as the site that defined it', () => {
    const bad = standard('PAY_0_1@site.example')
    const { service, removed, registry } = rig({ declaration: bad, origin: ORIGIN }, { declaration: standard('PAY_0_1@other.example'), origin: OTHER_ORIGIN })
    service.setRevocations({ issued: 5, entries: [{ kind: 'code', value: 'PAY_0_1@site.example', reason: 'It hides a transfer.' }] })
    expect(uninstallRevokedStandards({ integrations: service, registry })).toEqual([`${ORIGIN}#std`])
    expect(removed).toEqual([{ code: 'PAY_0_1@site.example', installer: { official: false, host: ORIGIN } }])
  })

  it('are all taken out when the whole site is named, and by the hash of the declaration', () => {
    const one = standard('PAY_0_1@site.example')
    const { service, removed, registry } = rig({ declaration: one, origin: ORIGIN })
    service.setRevocations({ issued: 5, entries: [{ kind: 'hash', value: declarationHashOf(one), reason: 'Bad.' }] })
    expect(uninstallRevokedStandards({ integrations: service, registry })).toEqual([`${ORIGIN}#std`])
    expect(removed).toHaveLength(1)
  })

  it('leave nothing to do when the list names no standard, and a standard that was not held is not counted', () => {
    const { service, removed, registry } = rig({ declaration: standard('PAY_0_1@site.example'), origin: ORIGIN })
    expect(uninstallRevokedStandards({ integrations: service, registry })).toEqual([])
    expect(removed).toEqual([])
    service.setRevocations({ issued: 5, entries: [{ kind: 'origin', value: ORIGIN, reason: 'A fake site.' }] })
    expect(uninstallRevokedStandards({ integrations: service, registry: { uninstall: () => false } })).toEqual([])
  })
})
