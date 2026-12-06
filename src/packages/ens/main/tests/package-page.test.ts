// The record page is the page of the ENS package: the manifest names it as the package's page, so the install adds it as that page and the browser opens it from `orivon://integrations/GUI/orivon.ens`,
// and the resolver, which only reads, sends a site that asks it to change a name there.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../../contracts/index.js'
import { conditionWordsOf } from '../../../../integrations/condition-report.js'
import { isPackagePage, rowKeysOf } from '../../../../integrations/registry-model.js'
import { RECORD_CHANGE_ELSEWHERE } from '../../integration/answers.js'
import { ENS_PACKAGE } from '../../integration/declaration.js'
import { ensManifest } from '../../manifest.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ENTRY } from '../../records/declaration.js'

describe('the page of the ENS package', () => {
  const manifest = JSON.parse(ensManifest(['index.html', ENS_RECORDS_ENTRY])) as { package: { gui?: string }, integrations: Integration[] }

  it('is the record page: the manifest names its file as the package\'s page, and only the record page is that file', () => {
    expect(manifest.package.gui).toBe(ENS_RECORDS_ENTRY)
    const pages = manifest.integrations.filter((declaration) => isPackagePage(declaration, manifest.package.gui))
    expect(pages.map((declaration) => declaration.id)).toEqual([ENS_RECORDS_DECLARATION.id])
    expect(rowKeysOf(ENS_RECORDS_DECLARATION, manifest.package.gui)).toEqual([`page:${ENS_RECORDS_DECLARATION.id}`])
  })

  it('is where the resolver sends a site that asks it to change a name, in words the router tells whole', () => {
    expect(RECORD_CHANGE_ELSEWHERE).toContain(`orivon://integrations/GUI/${ENS_PACKAGE}`)
    expect(conditionWordsOf(RECORD_CHANGE_ELSEWHERE)).toBe(RECORD_CHANGE_ELSEWHERE)
  })
})
