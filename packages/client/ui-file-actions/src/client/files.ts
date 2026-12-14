/** Original-byte transfer, platform save selection, and pasteable image encoding. */
import { resolveDragFileName } from '@deepseek-ai/dsh-util-file-drag'
import { writeImageClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DesktopFileActions, FileActions, FileActionSource, FileSaveResult } from '../types.ts'

/**
 * Keep compatible filename suffixes and repair known MIME conflicts without changing bytes.
 * @param name - suggested original name.
 * @param mediaType - source MIME, optionally including parameters.
 * @returns safe filename preserving unknown formats.
 */
export function exportName(name: string | undefined, mediaType: string): string {
  return resolveDragFileName({ name: name ?? 'image', mediaType })
}

/** File action owner; browser download requests never imply a saved path. */
export class BrowserFileActions implements FileActions {
  private downloadUrl: string | undefined
  private readonly lifetime = new AbortController()
  readonly canSaveAs: boolean
  constructor(private readonly desktop: DesktopFileActions | undefined) {
    this.canSaveAs = desktop !== undefined
  }
  private async read(source: FileActionSource): Promise<Blob> {
    this.lifetime.signal.throwIfAborted()
    if (source.read !== undefined) return source.read(this.lifetime.signal)
    const url = new URL(source.url)
    if (!['http:', 'https:', 'blob:', 'data:', 'dsh-app:'].includes(url.protocol)) throw new Error('Unsupported file source')
    if (this.desktop !== undefined && ['http:', 'https:'].includes(url.protocol) && url.origin !== location.origin) {
      const content = await this.desktop.readClipboardImage(url.href)
      this.lifetime.signal.throwIfAborted()
      return new Blob([new Uint8Array(content.bytes)], { type: content.mediaType || source.mediaType || '' })
    }
    const response = await fetch(source.url, { signal: this.lifetime.signal, referrerPolicy: 'no-referrer' })
    if (!response.ok) throw new Error('Original file unavailable')
    return response.blob()
  }
  async save(source: FileActionSource, mode: 'download' | 'saveAs'): Promise<FileSaveResult> {
    this.lifetime.signal.throwIfAborted()
    if (this.desktop !== undefined) {
      const blob = source.read === undefined ? undefined : await source.read(this.lifetime.signal)
      this.lifetime.signal.throwIfAborted()
      const url = blob === undefined ? source.url : URL.createObjectURL(blob)
      try {
        const result = await this.desktop.save({ url, mode,
          ...(source.name === undefined ? {} : { name: source.name }),
          ...(blob?.type || source.mediaType ? { mediaType: blob?.type || source.mediaType } : {}),
        })
        this.lifetime.signal.throwIfAborted()
        return result
      } finally { if (blob !== undefined) URL.revokeObjectURL(url) }
    }
    if (mode === 'saveAs') throw new Error('Save as requires Desktop')
    const suggested = source.name ?? (URL.canParse(source.url) ? new URL(source.url).pathname.split('/').pop() : undefined)
    const blob = await this.read(source)
    this.lifetime.signal.throwIfAborted()
    const name = exportName(suggested, blob.type || source.mediaType || '')
    const url = URL.createObjectURL(blob)
    if (this.downloadUrl !== undefined) URL.revokeObjectURL(this.downloadUrl)
    this.downloadUrl = url
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = name
    document.body.append(anchor); anchor.click(); anchor.remove()
    return { status: 'requested' }
  }
  async copyImage(source: FileActionSource): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    // The read promise reaches ClipboardItem unwrapped so the write starts
    // inside the gesture that asked for the copy.
    await writeImageClipboard(this.read(source))
  }
  /** Cancel reads and release browser download URLs when the plugin unloads. */
  dispose(): void {
    this.lifetime.abort()
    if (this.downloadUrl !== undefined) URL.revokeObjectURL(this.downloadUrl)
    this.downloadUrl = undefined
  }
}
