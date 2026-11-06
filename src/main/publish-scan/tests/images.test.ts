import { describe, expect, it } from 'vitest'
import { imageFormatOf, scanImage } from '../images.js'
import { XMP_PACKET, XMP_WITH_GPS, concat, heicOf, jpegOf, pngOf, text, tiffOf, webpOf } from './fixtures.test-helpers.js'

const kinds = (bytes: Uint8Array): string[] => scanImage(bytes, 'a.img').map((finding) => finding.kind)

describe('the format of an image', () => {
  it('is read from the first bytes and not from the name', () => {
    expect(imageFormatOf(jpegOf())).toBe('jpeg')
    expect(imageFormatOf(pngOf())).toBe('png')
    expect(imageFormatOf(webpOf())).toBe('webp')
    expect(imageFormatOf(heicOf())).toBe('heic')
    expect(imageFormatOf(new TextEncoder().encode('just text'))).toBeUndefined()
  })
})

describe('GPS in a photo', () => {
  it('is a finding of its own in a JPEG, a PNG, a WebP and a HEIC, apart from the other metadata', () => {
    const exif = tiffOf({ ifd0: [0x010f, 0x0110], gps: [1, 2, 3, 4] })
    for (const bytes of [jpegOf({ exif }), pngOf({ exif }), webpOf({ exif }), heicOf({ exif })]) {
      const found = scanImage(bytes, 'photos/team.img')
      expect(found.map((finding) => finding.kind).sort()).toEqual(['image-metadata', 'location'])
      expect(found.find((finding) => finding.kind === 'location')).toMatchObject({ severity: 'block', path: 'photos/team.img' })
    }
  })

  it('is found in an XMP packet that names a position', () => {
    for (const bytes of [jpegOf({ xmp: XMP_WITH_GPS }), pngOf({ xmp: XMP_WITH_GPS }), webpOf({ xmp: XMP_WITH_GPS }), heicOf({ xmp: XMP_WITH_GPS })]) {
      expect(kinds(bytes).sort()).toEqual(['image-metadata', 'location'])
    }
  })

  it('is found when the PNG keeps its EXIF as an ImageMagick raw profile', () => {
    expect(kinds(pngOf({ rawExif: tiffOf({ gps: [2, 4] }) }))).toEqual(['location'])
  })

  it('is not claimed for a photo whose GPS directory is empty', () => {
    expect(kinds(jpegOf({ exif: tiffOf({ ifd0: [0x0112], gps: [] }) }))).toEqual([])
  })
})

describe('the other metadata of a photo', () => {
  it('names the kinds of fact EXIF carries, by fixed words', () => {
    const found = scanImage(jpegOf({ exif: tiffOf({ ifd0: [0x010f, 0x0110, 0x013b], exif: [0x9003], thumbnail: true }) }), 'a.jpg')
    expect(found).toHaveLength(1)
    expect(found[0]?.reason).toBe('EXIF (camera, author, date, embedded thumbnail) metadata inside the image')
  })

  it('finds XMP in each format', () => {
    for (const bytes of [jpegOf({ xmp: XMP_PACKET }), pngOf({ xmp: XMP_PACKET }), webpOf({ xmp: XMP_PACKET }), heicOf({ xmp: XMP_PACKET })]) {
      const found = scanImage(bytes, 'a.img')
      expect(found).toHaveLength(1)
      expect(found[0]).toMatchObject({ kind: 'image-metadata', reason: 'XMP metadata inside the image' })
    }
  })

  it('finds IPTC in a JPEG and says all three when a photo has them', () => {
    expect(scanImage(jpegOf({ iptc: true }), 'a.jpg')[0]?.reason).toBe('IPTC metadata inside the image')
    const all = scanImage(jpegOf({ exif: tiffOf({ ifd0: [0x0131] }), xmp: XMP_PACKET, iptc: true }), 'a.jpg')
    expect(all[0]?.reason).toBe('EXIF (software) and XMP and IPTC metadata inside the image')
  })

  it('finds EXIF in a PNG chunk, a WebP chunk and a HEIC item', () => {
    const exif = tiffOf({ ifd0: [0x010f] })
    for (const bytes of [pngOf({ exif }), webpOf({ exif }), heicOf({ exif }), pngOf({ rawExif: exif })]) {
      expect(scanImage(bytes, 'a.img')[0]?.reason).toBe('EXIF (camera) metadata inside the image')
    }
  })

  it('passes a photo with nothing but its orientation, and a plain comment', () => {
    expect(kinds(jpegOf({ exif: tiffOf({ ifd0: [0x0112] }), comment: 'made by hand' }))).toEqual([])
    expect(kinds(pngOf({ text: 'made by hand' }))).toEqual([])
    expect(kinds(webpOf())).toEqual([])
    expect(kinds(heicOf())).toEqual([])
  })

  it('says an EXIF block it cannot read is there, and survives cut and hostile bytes', () => {
    const damaged = jpegOf({ exif: tiffOf({ ifd0: [0x010f] }).subarray(0, 20) })
    expect(scanImage(damaged, 'a.jpg')[0]?.kind).toBe('image-metadata')
    const hostile = jpegOf({ exif: Uint8Array.of(0x4d, 0x4d, 0, 42, 0xff, 0xff, 0xff, 0xff) })
    expect(() => scanImage(hostile, 'a.jpg')).not.toThrow()
    for (const cut of [4, 10, 40]) {
      expect(() => scanImage(jpegOf({ exif: tiffOf({ gps: [1] }) }).subarray(0, cut), 'a.jpg')).not.toThrow()
      expect(() => scanImage(pngOf({ xmp: XMP_PACKET }).subarray(0, cut + 20), 'a.png')).not.toThrow()
    }
  })

  it('reads a chunk that is megabytes long whose keyword is megabytes long without failing the scan', () => {
    const big = new Uint8Array(3 * 1024 * 1024).fill(0x41)
    const chunk = (type: string): Uint8Array => concat(Uint8Array.of(0, 0x30, 0, 1), text(type), big, Uint8Array.of(0), Uint8Array.of(0, 0, 0, 0))
    const png = concat(pngOf().subarray(0, 8), chunk('tEXt'), chunk('iTXt'), chunk('zTXt'))
    expect(() => scanImage(png, 'big.png')).not.toThrow()
    expect(scanImage(png, 'big.png')).toEqual([])
  })
})
