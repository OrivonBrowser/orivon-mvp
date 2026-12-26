// The folders a website's files can land in, which no declared program is started from: the system's downloads folder and the one chosen in Settings.
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: (name: string) => name === 'home' ? '/home/person' : '/home/person/Downloads' }, session: {}, shell: {} }))

const { downloadFolders, machineDeps } = await import('../folder-runner.js')

describe('the folders downloads go to', () => {
  it('are the system\'s, and the one chosen in Settings as it is now, unless that one holds the home folder', () => {
    expect(downloadFolders('/home/person')).toEqual(['/home/person/Downloads'])
    let chosen = '/media/person/disk/saved'
    machineDeps({ get: () => chosen } as never)
    expect(downloadFolders('/home/person')).toEqual(['/home/person/Downloads', chosen])
    for (chosen of ['', '/home/person', '/home', '/']) expect(downloadFolders('/home/person'), chosen).toEqual(['/home/person/Downloads'])
  })
})
