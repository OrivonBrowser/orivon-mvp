// Hands a file to the operating system as a drag, for the person to drop on a folder, a program or a page.
import { nativeImage } from 'electron'
import type { NativeImage } from 'electron'
import type { DragSource } from './drag-source.js'

/** The sheet of paper a row shows, filled so it reads on any desktop, at 32 and 64 px. Electron takes no SVG here, and starts no drag at all for an empty picture. */
const SHEET = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAflBMVEWZnJ/r6+xZW11dY2dUWV7d3t8Af39eYmd+goX///8AAAD+/v5/f39YXWPDxcZiZmpdYWeIi45kZ2xkaG5PVFlhZmtvcneZmZkAAP8/P38/f39cXGZMZmZlaG5gY2hZXGIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQZndjAAAAIHRSTlP+WCBb4v8Cu/8DAP8C/vy8/vtg/v7J+QUBBAQcClOaWJU02kUAAACtSURBVHja7dPZDoIwEIXhyuLSMtAyFJH1/d8SSnGkOnhv4n/bLwUSjpC+NtsVyVdCcmUfoB9KKi4jeQvAueksagoRJ3nfg4ccsTbUYusTCbE+0UKuKNSgcxIeFAFAU0H6FBzQqUhQTP5bOABKGQCMV8He4N4UMTkC18oFeDkCKncJXRwCr+APfhRYDlgCb7+9r8ZxOdhuCIezzcd2TcZPzzf038bLrDuYv6vdDmbMIDDfS3JRNgAAAABJRU5ErkJggg=='
const SHEET_2X = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAflBMVEViY2ZVWmHw8PNhZ2ujpqj///8/Pz8rLzeTl5vZ2tsAAAD+/v5iZmtYXGJ3en5eYWY/f39/f39SV1xeYmevsbNeYmdVVVWHio5gZWmSlJh5fIBdYmi/v7/ExcdhYmnk5OUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWdOXMAAAAIHRSTlMdQECD/wQEQED/AP79/v5gBAL//P68A/64//9PBP9G/7WqvxsAAAFBSURBVHja7dfbboMwDAbgbGUnYsNCGBDo2vd/yzlhG4G6kNCLVVp+iauGrwa5qi3yGyPuDFCqUVcTADSr36U2AZWLQ9d98OkeeEH495ewFl4QXv0nAM3eqm0Ahvy4WoHQdBIrJnoU9AsjCL8AOmNqJq4EQFM/5k9XgXf7BrCQXHq0z6bhLC+FBdCzQEEACajfSDjuqMACdJFyvhBCgeozq+hzeorXuRAOSDMK7bwfIgDZWqEo9JA/7wOcoHHek1GANAiuW8UkhALoOiz77uqSjkc2EqDf1EMkYHvA/2VFV5BVOGUPIOt2CuwBli/kJqBIQAISkIAEJOA/Af0f/rmuDdt+DB2C07TcBI37ftDO/YJfOAY3Um/FzVgNt3A0GyvPb0p/Owteun52r+4g+Fl5e+3jj0UsnmOaxQZ6b7vzjnwBzTq8blkXxboAAAAASUVORK5CYII='

let picture: NativeImage | undefined

function dragPicture (): NativeImage {
  if (picture === undefined) {
    picture = nativeImage.createFromDataURL(SHEET)
    picture.addRepresentation({ scaleFactor: 2, dataURL: SHEET_2X })
  }
  return picture
}

/** On Linux and Windows `startDrag` returns only when the file is let go, and messages still arrive meanwhile: a second drag must not start inside the first. */
let dragging = false

/** Starts the drag of `file`. False when another is being dragged already, or Electron refuses. */
export function startFileDrag (file: string, from: DragSource): boolean {
  if (dragging) return false
  dragging = true
  try {
    from.startDrag({ file, icon: dragPicture() })
    return true
  } catch (error) {
    console.error('[orivon] dragging a download failed:', error)
    return false
  } finally {
    dragging = false
  }
}
