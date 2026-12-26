import { describe, expect, it } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { NO_DISK_LIMIT_NOTE } from '../grant-prompt-disk.js'
import { describeGrantRequest, describeInstallConsent } from '../grant-prompt-render.js'
import { describeInstallPanel } from '../install-consent-panel.js'

const ORIGIN = 'https://app.example'

describe('an fs question says when nothing limits the disk space', () => {
  const unbounded = manifestWith({ fs: {} })
  const bounded = manifestWith({ fs: { quotaBytes: 1024 } })

  it('says it for an app that declares no quota, in the question, the whole set and the switch panel', () => {
    expect(describeGrantRequest(ORIGIN, unbounded, 'fs', []).detail).toContain(NO_DISK_LIMIT_NOTE)
    expect(describeInstallConsent(ORIGIN, unbounded, ['fs']).detail).toContain(NO_DISK_LIMIT_NOTE)
    expect(describeInstallPanel(ORIGIN, unbounded, ['fs']).rows[0]?.explanation).toBe(NO_DISK_LIMIT_NOTE)
  })

  it('says nothing for an app that declares one', () => {
    expect(describeGrantRequest(ORIGIN, bounded, 'fs', []).detail).not.toContain(NO_DISK_LIMIT_NOTE)
    expect(describeInstallPanel(ORIGIN, bounded, ['fs']).rows[0]?.explanation).toBeUndefined()
  })
})
