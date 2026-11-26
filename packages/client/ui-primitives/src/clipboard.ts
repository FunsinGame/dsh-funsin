// Host clipboard write shared by Web UI copy controls. Success feedback stays
// with each control; this helper reports whether the host accepted a write and
// leaves focus where it found it.

/**
 * Attempt the async Clipboard API write.
 * @param text - the exact text to place on the clipboard.
 * @returns true only when the host accepted the write.
 */
async function writeWithClipboardApi(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
  } catch (_error) {
    // A denied permission can block the async API while execCommand still works; the caller tries it below.
    return false
  }
  return true
}

/**
 * Encode one image as PNG bytes. The clipboard accepts `image/png` most
 * reliably, so other browser-decodable formats are redrawn into a canvas.
 * @param image - source image bytes.
 * @returns the source for a PNG, otherwise the re-encoded PNG.
 */
async function pngOf(image: Blob): Promise<Blob> {
  if (image.type === 'image/png') return image
  const objectUrl = URL.createObjectURL(image)
  const decoded = new Image()
  decoded.src = objectUrl
  try {
    await decoded.decode()
  } catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
  }
  try {
    const canvas = document.createElement('canvas')
    canvas.width = decoded.naturalWidth
    canvas.height = decoded.naturalHeight
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('Image conversion unavailable')
    context.drawImage(decoded, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => {
        if (value === null) reject(new Error('Image conversion failed'))
        else resolve(value)
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Write one image to the host clipboard as a pasteable PNG. The encode promise
 * enters `ClipboardItem` before this function awaits it, so the clipboard write
 * begins inside the triggering user gesture.
 * @param image - source image bytes, or a promise of them from an authorized read.
 * @returns after the host accepted the write.
 * @throws when the Clipboard API is unavailable, the image cannot be decoded or
 * converted, or the browser refuses the write.
 */
export async function writeImageClipboard(image: Blob | Promise<Blob>): Promise<void> {
  // As with writeText, insecure contexts and non-browser runtimes omit the API.
  /* oxlint-disable-next-line typescript/no-unnecessary-condition */
  if (typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem !== 'function') {
    throw new Error('Image clipboard is unavailable')
  }
  const png = Promise.resolve(image).then(pngOf)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

/**
 * Write text to the host clipboard, preferring the async Clipboard API and
 * falling back to `execCommand('copy')` when that API is missing (jsdom,
 * insecure contexts) or refuses the write (for example, a denied clipboard
 * permission). The fallback replaces the page selection and succeeds only while
 * the triggering user gesture's transient activation is still valid.
 * @param text - the exact text to place on the clipboard.
 * @returns true only when the host accepted the write.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  // lib.dom types clipboard non-optional, but insecure contexts omit it —
  // that runtime gap is exactly what this guard detects.
  /* oxlint-disable-next-line typescript/no-unnecessary-condition */
  if (typeof navigator.clipboard?.writeText === 'function') {
    if (await writeWithClipboardApi(text)) return true
  }
  // execCommand('copy') is the only clipboard fallback where the async API
  // is missing or refused; deprecated but deliberately retained.
  /* oxlint-disable typescript/no-deprecated */
  const exec = typeof document.execCommand === 'function'
    ? document.execCommand.bind(document)
    : undefined
  if (exec === undefined) return false
  // Selecting the textarea moves focus; return it so a keyboard user stays on the copy control.
  const focused = document.activeElement
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.left = '-9999px'
  try {
    document.body.appendChild(el)
    el.select()
    return exec('copy')
  } catch {
    return false
  } finally {
    el.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
  /* oxlint-enable typescript/no-deprecated */
}
