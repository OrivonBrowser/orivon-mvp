// Media types: the extension table manual mode and ERC-7087 use, the type a `mime.content` attribute may declare, and a small
// sniffer for an answer that declares nothing. The client reports a type; what a type may do is the host's.

import { strictText } from './bytes.js'

export const EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  json: 'application/json',
  map: 'application/json',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  vtt: 'text/vtt',
  xml: 'application/xml',
  pdf: 'application/pdf',
  wasm: 'application/wasm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  zip: 'application/zip',
  gz: 'application/gzip'
})

/** The type of an extension without its dot, or '' for one this table lacks. */
export const typeOfExtension = (ext: string): string => (Object.hasOwn(EXTENSIONS, ext.toLowerCase()) ? EXTENSIONS[ext.toLowerCase()] ?? '' : '')

/** The extension of the last path segment, without the dot, or null when that segment has none. */
export function extensionOf (path: string): string | null {
  const segment = path.slice(path.lastIndexOf('/') + 1)
  const dot = segment.lastIndexOf('.')
  return dot < 0 ? null : segment.slice(dot + 1)
}

/** Manual mode (ERC-6860): no extension means a page, a known extension names its type, an unknown one declares nothing ('') so the caller sniffs. */
export function manualMime (path: string): string {
  const ext = extensionOf(path)
  return ext === null ? 'text/html' : typeOfExtension(ext)
}

/** ERC-7087: the type a `mime.content` value declares, `type/subtype` with optional parameters, or '' when it is not one. */
export function checkedContentType (value: string): string {
  return /^[^/\s]+\/[^/\s]+(?:,[^=\s]+=[^=\s]+)?$/.test(value) && !/[\r\n]/.test(value) ? value : ''
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean => signature.every((byte, index) => bytes[at + index] === byte)
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

/** The longest prefix of at most `max` bytes that does not end inside a UTF-8 sequence. */
function trimToBoundary (bytes: Uint8Array, max: number): number {
  let end = max
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--
  return end
}

function looksLikeJson (bytes: Uint8Array): boolean {
  if (bytes.length > 262_144) return true
  const text = strictText(bytes)
  if (text === null) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** A guess at what bytes are, from their first bytes: a binary format by signature, then markup, JSON and text; anything else is `application/octet-stream`. */
export function sniffMime (bytes: Uint8Array): string {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif'
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp'
  if (startsWith(bytes, ascii('ftypavif'), 4)) return 'image/avif'
  if (startsWith(bytes, ascii('%PDF-'))) return 'application/pdf'
  if (startsWith(bytes, [0x00, 0x61, 0x73, 0x6d])) return 'application/wasm'
  if (startsWith(bytes, ascii('wOF2'))) return 'font/woff2'
  if (startsWith(bytes, ascii('wOFF'))) return 'font/woff'
  if (startsWith(bytes, ascii('OggS'))) return 'audio/ogg'
  const head = bytes.subarray(0, 1024)
  if (head.some((byte) => byte === 0 || byte < 9 || (byte > 13 && byte < 32 && byte !== 27))) return 'application/octet-stream'
  const text = strictText(head.length < bytes.length ? bytes.subarray(0, trimToBoundary(bytes, 1024)) : head)
  if (text === null) return 'application/octet-stream'
  const trimmed = text.replace(/^\uFEFF/, '').trimStart().toLowerCase()
  if (/^<svg[\s>]/.test(trimmed) || (/^<\?xml/.test(trimmed) && trimmed.includes('<svg'))) return 'image/svg+xml'
  if (/^(?:<!doctype html|<html|<head|<body|<script|<style|<!--|<div|<p[\s>]|<h[1-6][\s>]|<a[\s>]|<img[\s>])/.test(trimmed)) return 'text/html'
  if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && looksLikeJson(bytes)) return 'application/json'
  return 'text/plain'
}
