import { describe, expect, it, vi } from 'vitest'
import { choicesStep, deleteStepsOf } from '../delete-plan.js'
import type { DeleteParts } from '../delete-plan.js'
import type { DeleteStep } from '../delete-site-data.js'
import type { IntegrationSteps } from '../integration-steps.js'

// The order of a Delete: what an integration that stays keeps depends on which step runs before which, so the list is checked whole.

const named = (name: string): DeleteStep => ({ name, run: () => {} })

const INTEGRATION = ['keptRecords', 'dashboardHeld', 'keptFiles', 'walletConnections', 'integrations', 'released', 'removedConnections', 'removedFiles', 'removedFolders', 'addresses', 'keptDashboard'] as const
const OTHERS = ['offlineDownload', 'offlineServing', 'permissions', 'sharedLibraries', 'feedKeys', 'choices', 'loadChoices', 'confirmedGrants', 'accountSpecific', 'onTheFly', 'modelCalls', 'extensions', 'browserStorage', 'files', 'list'] as const

function parts (): DeleteParts {
  const integration = Object.fromEntries(INTEGRATION.map((key) => [key, named(key)])) as unknown as IntegrationSteps
  const others = Object.fromEntries(OTHERS.map((key) => [key, named(key)])) as unknown as Omit<DeleteParts, 'integration'>
  return { integration, ...others }
}

const ORDER = [
  'keptRecords',
  'dashboardHeld',
  'offlineDownload', 'offlineServing', 'permissions', 'sharedLibraries',
  'keptFiles',
  'choices', 'loadChoices', 'confirmedGrants',
  'walletConnections',
  'accountSpecific', 'onTheFly',
  'integrations', 'released', 'removedConnections', 'removedFiles', 'removedFolders', 'feedKeys', 'addresses', 'keptDashboard',
  'modelCalls',
  'extensions', 'browserStorage', 'files', 'list'
]

describe('the steps of a Delete', () => {
  it('run in this order, each once: dropping or moving one changes what a kept integration keeps', () => {
    expect(deleteStepsOf(parts()).map((step) => step.name)).toEqual(ORDER)
  })

  it('set aside the records this version cannot read before any step that spares what they hold', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names[0]).toBe('keptRecords')
  })

  it('note what the dashboard held before the permissions step takes it, and give it back after the removal', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('dashboardHeld')).toBeLessThan(names.indexOf('permissions'))
    expect(names.indexOf('keptDashboard')).toBeGreaterThan(names.indexOf('integrations'))
    expect(names.indexOf('keptDashboard')).toBeLessThan(names.indexOf('browserStorage'))
  })

  it('release what a site keeps only while it has an integration after every removal, and before the storage', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('released')).toBeGreaterThan(names.indexOf('integrations'))
    expect(names.indexOf('released')).toBeLessThan(names.indexOf('browserStorage'))
  })

  it('forget the connections of a removed integration after its removal, and the files it kept and its files folder after that', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('removedConnections')).toBe(names.indexOf('released') + 1)
    expect(names.indexOf('removedFiles')).toBe(names.indexOf('removedConnections') + 1)
    expect(names.indexOf('removedFolders')).toBe(names.indexOf('removedFiles') + 1)
  })

  it('delete the lasting addresses after every integration the person ticked is removed, so one that went no longer holds its own, and after the announces were withdrawn', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('addresses')).toBeGreaterThan(names.indexOf('integrations'))
    expect(names.indexOf('addresses')).toBeGreaterThan(names.indexOf('keptFiles'))
    expect(names.indexOf('addresses')).toBeLessThan(names.indexOf('browserStorage'))
  })

  it('forget the feed keys after the permissions: a site that cannot publish any more is not left with a key to sign with', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('feedKeys')).toBeGreaterThan(names.indexOf('permissions'))
  })

  it('forget the feed keys after every integration the person ticked is removed, so one whose removal was refused still holds its keys', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('feedKeys')).toBeGreaterThan(names.indexOf('integrations'))
    expect(names.indexOf('feedKeys')).toBeLessThan(names.indexOf('browserStorage'))
  })

  it('end the integrations before the browser storage they ran over', () => {
    const names = deleteStepsOf(parts()).map((step) => step.name)
    expect(names.indexOf('onTheFly')).toBeLessThan(names.indexOf('browserStorage'))
    expect(names.indexOf('integrations')).toBeLessThan(names.indexOf('browserStorage'))
  })
})

describe('the step that forgets where the site was chosen to take links', () => {
  const rig = (choices: readonly string[]) => {
    const forgotten: string[] = []
    const schemesOf = vi.fn(() => ['mailto', 'magnet'])
    const deps = {
      schemes: { choicesOf: vi.fn(() => choices), forget: (scheme: string) => { forgotten.push(scheme); return true }, schemesOf },
      forgetDevices: vi.fn(),
      forgetRoute: vi.fn(),
      resetSettings: vi.fn()
    }
    return { step: choicesStep(deps), deps, forgotten, schemesOf }
  }

  it('forgets the schemes the site was chosen for and no scheme an installed integration takes', () => {
    const { step, deps, forgotten, schemesOf } = rig(['magnet'])
    step.run('https://site.example')
    expect(forgotten).toEqual(['magnet'])
    expect(deps.schemes.choicesOf).toHaveBeenCalledWith('https://site.example')
    expect(schemesOf).not.toHaveBeenCalled()
  })

  it('also forgets its devices, its route and its settings', () => {
    const { step, deps } = rig([])
    step.run('https://site.example')
    expect(deps.forgetDevices).toHaveBeenCalledExactlyOnceWith('https://site.example')
    expect(deps.forgetRoute).toHaveBeenCalledExactlyOnceWith('https://site.example')
    expect(deps.resetSettings).toHaveBeenCalledExactlyOnceWith('https://site.example')
  })

  it('is named by what it forgets', () => {
    expect(rig([]).step.name).toBe('link, device and tunnel choices')
  })
})
