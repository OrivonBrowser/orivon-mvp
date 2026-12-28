import { gzip } from 'pako'
import { describe, expect, it } from 'vitest'
import { encodeBase64 } from '../encoding.js'
import { EthfsRefused } from '../refused.js'
import { contentTypeOfFile, fileOfStored } from '../stored.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const decoded = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

describe('the file a stored text holds', () => {
  it('is the bytes behind base64 text, as the web uploader writes them', () => {
    expect(decoded(fileOfStored(encodeBase64(text('<p>hi</p>'))))).toBe('<p>hi</p>')
  })

  it('is gunzipped after base64, and when the text is a gzip member itself', () => {
    const member = gzip(text('<p>zipped</p>'))
    expect(decoded(fileOfStored(encodeBase64(member)))).toBe('<p>zipped</p>')
    expect(decoded(fileOfStored(member))).toBe('<p>zipped</p>')
  })

  it('is the text itself when it is not base64 in its one spelling', () => {
    for (const raw of ['<p>hi</p>', 'abc', 'YWJj\n', 'YWJj YWJj', 'YWJ=']) expect(decoded(fileOfStored(text(raw))), raw).toBe(raw)
  })

  it('refuses a gzip member that is cut, trails bytes, or inflates past the bound', () => {
    const member = gzip(text('<p>zipped</p>'))
    const reason = (stored: Uint8Array, bound?: number): string | undefined => {
      try {
        fileOfStored(stored, bound)
      } catch (error) {
        return error instanceof EthfsRefused ? error.reason : 'other'
      }
      return undefined
    }
    expect(reason(member.subarray(0, member.length - 4))).toBe('bad-gzip')
    expect(reason(new Uint8Array([...member, 0]))).toBe('trailing-data')
    expect(reason(gzip(new Uint8Array(100_000)), 1000)).toBe('bomb')
  })
})

describe('the type of a file with no name', () => {
  it('is HTML when it starts like a page, and nothing is guessed otherwise', () => {
    for (const page of ['<!doctype html><p>x', '  \n<html>', '<!-- c --><p>', '﻿<p>x</p>']) expect(contentTypeOfFile(text(page)), page).toBe('text/html; charset=utf-8')
    for (const other of ['{"a":1}', 'plain text', '<svg xmlns="http://www.w3.org/2000/svg"/>', '']) expect(contentTypeOfFile(text(other)), other).toBeUndefined()
  })
})
