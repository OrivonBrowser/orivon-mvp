// test:changed reads resources/preinstalled-sites/
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'
import { originOf } from '../../../src/main/preinstalled/snapshot.js'
import { PREINSTALLED_SITES_DIR, folderFiles, preinstalledRecords, preinstalledSnapshots } from '../bundles/preinstalled-sites-bundle.js'

const root = process.cwd()

const filesUnder = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
  const path = join(folder, name)
  return statSync(path).isDirectory() ? filesUnder(path).map((file) => `${name}/${file}`) : [name]
})

describe('the sites this build lists', () => {
  it('each have a folder whose files hash to the list, declare every listed id, and are carried whole', async () => {
    const snapshots = await preinstalledSnapshots(root)
    expect(snapshots.map((snapshot) => snapshot.folder)).toEqual(PREINSTALLED_SITES.map((site) => site.folder))
    for (const site of PREINSTALLED_SITES) {
      const carried = Object.keys(snapshots.find((snapshot) => snapshot.folder === site.folder)!.files).sort()
      const held = filesUnder(join(root, PREINSTALLED_SITES_DIR, site.folder)).map((path) => `/${path}`).sort()
      expect(carried, `${site.folder}: every file of the folder is a file the site published`).toEqual(held)
      expect([...folderFiles(root, site).keys()].sort()).toEqual(held)
    }
  })

  it('are named by an address a site is added from, and each listed id has a record beside the build', () => {
    for (const site of PREINSTALLED_SITES) expect(originOf(site)).toMatch(/^https:\/\//)
    const written = preinstalledRecords().map((record) => record.fileName)
    expect(written).toEqual(PREINSTALLED_SITES.flatMap((site) => site.ids.map((id) => `shipped-integrations/preinstalled-${site.folder}-${id}.json`)))
  })

  it('list a folder once and an id once', () => {
    expect(new Set(PREINSTALLED_SITES.map((site) => site.folder)).size).toBe(PREINSTALLED_SITES.length)
    for (const site of PREINSTALLED_SITES) expect(new Set(site.ids).size).toBe(site.ids.length)
  })
})
