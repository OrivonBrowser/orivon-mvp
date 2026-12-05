// The record page's script, joined to its document: it reads the form, asks `changeRecord` to make the change, and shows the words it ends in. It runs as the site does, with the `orivon` of any
// page: each code it uses is asked of the person, and the signing is confirmed on the browser's sheet, never here.
import type { OrivonUse } from '../../../contracts/index.js'
import { changeRecord } from './change.js'

const use = (window as unknown as { orivon?: { use?: OrivonUse } }).orivon?.use
const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

let busy = false
found('change').addEventListener('submit', (event) => {
  event.preventDefault()
  if (busy) return
  if (use === undefined) {
    found('result').textContent = 'This page has no way to ask for your account here.'
    return
  }
  busy = true
  found('result').textContent = 'Waiting for you to confirm on the sheet...'
  void changeRecord(use, new AbortController().signal, found<HTMLInputElement>('name').value, found<HTMLInputElement>('address').value)
    .then((words) => { found('result').textContent = words })
    .finally(() => { busy = false })
})
