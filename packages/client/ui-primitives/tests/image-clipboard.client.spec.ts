// @vitest-environment jsdom
/** Pasteable image clipboard writes: PNG pass-through, re-encoding, and refusals. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeImageClipboard } from '../src/client/clipboard.ts'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
const write = vi.fn<(items: unknown[]) => Promise<void>>()
let content: Record<string, Promise<Blob>> | undefined

beforeEach(() => {
  content = undefined
  write.mockReset().mockImplementation(async () => { await content?.['image/png'] })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
  vi.stubGlobal('ClipboardItem', function ClipboardItem(values: Record<string, Promise<Blob>>) {
    content = values
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (originalClipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard')
  else Object.defineProperty(navigator, 'clipboard', originalClipboard)
})

/** Decoded source image and its object-URL bookkeeping as jsdom's missing codec would return them. */
function browserImage(decode: () => Promise<void>) {
  const image = { naturalWidth: 2, naturalHeight: 3, src: '', decode: vi.fn(decode) }
  vi.stubGlobal('Image', function Image() { return image })
  const createObjectURL = vi.fn(() => 'blob:source')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createObjectURL
    static override revokeObjectURL = revokeObjectURL
  })
  return { image, createObjectURL, revokeObjectURL }
}

describe('writeImageClipboard', () => {
  it('hands existing PNG bytes to the clipboard unchanged', async () => {
    const png = new Blob(['png'], { type: 'image/png' })
    await writeImageClipboard(png)
    expect(write).toHaveBeenCalledOnce()
    expect(await content?.['image/png']).toBe(png)
  })

  it('starts the write from an authorized read promise', async () => {
    const png = new Blob(['png'], { type: 'image/png' })
    await writeImageClipboard(Promise.resolve(png))
    expect(await content?.['image/png']).toBe(png)
  })

  it('redraws another decodable format into PNG bytes', async () => {
    const { image, createObjectURL, revokeObjectURL } = browserImage(async () => {})
    const drawImage = vi.fn()
    // jsdom has no canvas renderer; the conversion contract is drawing and re-encoding.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
    const converted = new Blob(['PNG'], { type: 'image/png' })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => { callback(converted) })
    const gif = new Blob(['gif'], { type: 'image/gif' })

    await writeImageClipboard(gif)

    expect(createObjectURL).toHaveBeenCalledWith(gif)
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:source')
    expect(await content?.['image/png']).toBe(converted)
  })

  it('releases the decoded source when it cannot be decoded', async () => {
    const { revokeObjectURL } = browserImage(async () => { throw new Error('Decode failed') })
    await expect(writeImageClipboard(new Blob(['gif'], { type: 'image/gif' }))).rejects.toThrow('Decode failed')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:source')
  })

  it.each(['canvas', 'encoding'] as const)('releases the decoded source when %s conversion fails', async (failure) => {
    const { revokeObjectURL } = browserImage(async () => {})
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(failure === 'canvas' ? null : { drawImage: vi.fn() } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => { callback(null) })
    await expect(writeImageClipboard(new Blob(['gif'], { type: 'image/gif' }))).rejects.toThrow('conversion')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:source')
  })

  it('refuses a runtime without the clipboard API', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} })
    await expect(writeImageClipboard(new Blob(['png'], { type: 'image/png' }))).rejects.toThrow('unavailable')
    expect(write).not.toHaveBeenCalled()
  })

  it('refuses a runtime without ClipboardItem', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    await expect(writeImageClipboard(new Blob(['png'], { type: 'image/png' }))).rejects.toThrow('unavailable')
    expect(write).not.toHaveBeenCalled()
  })
})
