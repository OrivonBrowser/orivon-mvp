// The answers' file: one small JSON file in the profile, written whole or not at all and readable only by the person.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import type { AnswerStorage } from './origin-answers.js'

export function answersFile (path: string): AnswerStorage {
  return {
    load: () => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as unknown : undefined,
    save (file) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileAtomic(path, JSON.stringify(file), 0o600)
    },
    setAside () {
      const copy = `${path}.unreadable`
      if (!existsSync(copy)) copyFileSync(path, copy)
    }
  }
}
