import { describe, expect, it } from 'vitest'
import { dropForeignAppImage } from '../own-app-image.js'

const same = (path: string): string => path
const mounted = (dir: string): NodeJS.ProcessEnv => ({ APPIMAGE: '/home/ada/Some.AppImage', APPDIR: dir, ARGV0: 'some', OWD: '/home/ada', PATH: '/usr/bin' })

describe('dropForeignAppImage', () => {
  it('keeps the variables of the AppImage whose mount holds the executable', () => {
    const env = mounted('/tmp/.mount_Orivon')
    dropForeignAppImage(env, '/tmp/.mount_Orivon/orivon', same)
    expect(env).toEqual(mounted('/tmp/.mount_Orivon'))
  })

  it.each(['/tmp/.mount_Editor', '/tmp/.mount_Orivon-other', ''])('drops them when APPDIR (%s) does not hold the executable, and nothing else', (dir) => {
    const env = mounted(dir)
    dropForeignAppImage(env, '/tmp/.mount_Orivon/orivon', same)
    expect(env).toEqual({ PATH: '/usr/bin' })
  })

  it('drops an APPIMAGE that comes with no APPDIR', () => {
    const env: NodeJS.ProcessEnv = { APPIMAGE: '/home/ada/Some.AppImage' }
    dropForeignAppImage(env, '/opt/Orivon/orivon', same)
    expect(env).toEqual({})
  })

  it('compares the folders as the disk names them', () => {
    const env = mounted('/link')
    dropForeignAppImage(env, '/real/orivon', (path) => path === '/link' ? '/real' : path)
    expect(env['APPIMAGE']).toBeDefined()
  })
})
