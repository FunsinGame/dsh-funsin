import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ComposerAttachment, ComposerAttachmentsProps, ComposerImageAttachment, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  IconCheckOutlineRegular, IconCloseFillRegular, IconCopyOutlineRegular, IconRefreshOutlineRegular,
  IconWarningOutlineRegular, Tooltip, writeImageClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AttachmentRail } from '../AttachmentRail.tsx'
import type { AttachmentRailItem } from '../AttachmentRail.tsx'
import { DropOverlay } from '../DropOverlay.tsx'
import { FileCard } from '../FileCard.tsx'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { attachmentRailLabels, dropOverlayLabels, fileCardLabels, lightboxLabels } from './labels.ts'
import { installDocumentDropEvents } from './drop-events.ts'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ComposerAttachments.module.css'

/** Rail item retaining its browser-owned attachment for callbacks. */
interface ComposerRailItem extends AttachmentRailItem {
  attachment: ComposerAttachment
}

/** Copy outcome shown on the tile that asked for it until its timer expires. */
interface CopyFeedback {
  readonly id: DraftAttachmentId
  readonly copied: boolean
}

/** How long one copy outcome stays on its tile. */
const COPY_FEEDBACK_MS = 1200

/** File transfer lookup injected by this attachment implementation. */
export interface ComposerAttachmentsInjected {
  readonly readFileDrag: (transfer: DataTransfer) => File | undefined
}

/** The owner share and locale seat the attachment rail reads from its slot props. */
type ComposerAttachmentsInput = Pick<ComposerAttachmentsProps,
  | 'attachments' | 'canAcceptDrop' | 'onAddFiles' | 'onRemoveAttachment' | 'uploads' | 'onRetryFile'
  | 'uploadFailureText' | 'dropLimits' | 't' | 'useDocumentPortal'>

/** One rail item: the pending-file card, or the image thumbnail with its progress and removal. */
function ComposerRailCard({
  attachment, uploads, t, uploadFailureText, onRemove, onRetry, onOpenPreview, copyFeedback, onCopyImage,
}: {
  readonly attachment: ComposerAttachment
  readonly uploads: ComposerAttachmentsInput['uploads']
  readonly t: ComposerAttachmentsInput['t']
  readonly uploadFailureText: ComposerAttachmentsInput['uploadFailureText']
  readonly onRemove: ComposerAttachmentsInput['onRemoveAttachment']
  readonly onRetry: ComposerAttachmentsInput['onRetryFile']
  readonly onOpenPreview: (attachment: ComposerImageAttachment) => void
  readonly copyFeedback: CopyFeedback | null
  readonly onCopyImage: (attachment: ComposerImageAttachment) => void
}) {
  const remove = useCallback((): void => { onRemove(attachment.id) }, [attachment.id, onRemove])
  const retry = useCallback((): void => { onRetry(attachment.id) }, [attachment.id, onRetry])
  const upload = uploads[attachment.id]
  if (attachment.kind === 'file') {
    return (
      <FileCard
        name={attachment.file.name || t('file.label')}
        bytes={attachment.file.size}
        state={upload === undefined || upload.status === 'uploading'
          ? 'uploading'
          : upload.status === 'ready' ? 'ready' : 'error'}
        {...upload?.status === 'uploading' && upload.total !== undefined && upload.total > 0
          ? { progress: upload.loaded / upload.total }
          : {}}
        labels={fileCardLabels(t, attachment.file.name)}
        onRemove={remove}
        onRetry={retry}
      />
    )
  }
  // An uploading image shows its progress; a failed upload turns the thumbnail into its retry
  // control, except one the Host refused, which explains why and leaves removal as the way out.
  // The refusal is the only explanation of its warning, so a tap or click also pins it.
  const name = attachment.file.name || t('image.pending')
  const refusal = upload?.status === 'error' && upload.reason !== undefined
    ? uploadFailureText(upload.reason)
    : undefined
  const feedback = copyFeedback !== null && copyFeedback.id === attachment.id
    ? copyFeedback.copied ? 'copied' as const : 'failed' as const
    : undefined
  const copyLabel = feedback === 'copied'
    ? t('image.copied')
    : feedback === 'failed' ? t('image.copyFailed') : t('image.copy')
  return (
    <div className={css.imageItem}>
      {refusal !== undefined
        ? (
          <Tooltip label={refusal} side="top" delayMs={300} portal openOnClick>
            <button
              type="button"
              className={`${css.thumbnail} ${css.thumbnailFailed} ${css.thumbnailRefused}`}
              aria-label={refusal}
            >
              <img src={attachment.previewUrl} alt="" />
              <span className={css.failureGlyph} aria-hidden><IconWarningOutlineRegular size={16} /></span>
            </button>
          </Tooltip>
        )
        : upload?.status === 'error'
          ? (
            <Tooltip label={t('file.uploadFailed')} side="top" delayMs={300} portal>
              <button
                type="button"
                className={`${css.thumbnail} ${css.thumbnailFailed}`}
                aria-label={t('file.retry', { name })}
                onClick={() => { onRetry(attachment.id) }}
              >
                <img src={attachment.previewUrl} alt="" />
                <span className={css.failureGlyph} aria-hidden><IconRefreshOutlineRegular size={16} /></span>
              </button>
            </Tooltip>
          )
          : (
            <button
              type="button"
              className={css.thumbnail}
              title={t('image.openOriginal')}
              aria-busy={upload?.status === 'uploading'}
              onClick={() => { onOpenPreview(attachment) }}
            >
              <img src={attachment.previewUrl} alt={name} />
            </button>
          )}
      {upload?.status === 'uploading' && (
        <span className={css.progressTrack} aria-hidden>
          <span
            className={css.progressBar}
            style={upload.total === undefined || upload.total <= 0
              ? undefined
              : { width: `${String(Math.min(1, upload.loaded / upload.total) * 100)}%` }}
          />
        </span>
      )}
      {/* The bottom-right corner belongs to the progress track while the tile uploads. */}
      {upload?.status !== 'uploading' && (
        <button
          type="button"
          className={css.copy}
          title={copyLabel}
          aria-label={copyLabel}
          onClick={() => { onCopyImage(attachment) }}
        >
          {feedback === 'copied'
            ? <IconCheckOutlineRegular size={12} />
            : feedback === 'failed'
              ? <IconWarningOutlineRegular size={12} />
              : <IconCopyOutlineRegular size={12} />}
        </button>
      )}
      <button
        type="button"
        className={css.remove}
        aria-label={t('image.remove', { name })}
        onClick={() => { onRemove(attachment.id) }}
      >
        <IconCloseFillRegular size={12} />
      </button>
    </div>
  )
}

/** Draft image previews, pending-file cards, drop target, and original-image preview. */
export function ComposerAttachments({
  attachments, canAcceptDrop, onAddFiles, onRemoveAttachment, uploads, onRetryFile, uploadFailureText, dropLimits, t, readFileDrag,
  useDocumentPortal,
}: ComposerAttachmentsInput & InjectFace<ComposerAttachmentsInjected>) {
  const Portal = useDocumentPortal()
  const [preview, setPreview] = useState<ComposerImageAttachment | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyEpoch = useRef(0)
  const dragDepth = useRef(0)
  const closePreview = useCallback(() => { setPreview(null) }, [])
  useEffect(() => () => {
    copyEpoch.current += 1
    if (copyTimer.current !== null) clearTimeout(copyTimer.current)
  }, [])
  useEffect(() => {
    const live = new Set(attachments.map(attachment => attachment.id))
    if (preview !== null && !live.has(preview.id)) setPreview(null)
    if (copyFeedback !== null && !live.has(copyFeedback.id)) setCopyFeedback(null)
  }, [attachments, preview, copyFeedback])
  // A refused write reports on the tile; the image itself stays in the draft
  // either way, so nothing else in the composer changes.
  const copyImage = useCallback((attachment: ComposerImageAttachment) => {
    const epoch = copyEpoch.current
    void writeImageClipboard(attachment.file).then(
      () => true,
      () => false,
    ).then((copied) => {
      if (epoch !== copyEpoch.current) return
      setCopyFeedback({ id: attachment.id, copied })
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => {
        copyTimer.current = null
        setCopyFeedback(null)
      }, COPY_FEEDBACK_MS)
    })
  }, [])

  useEffect(() => {
    return installDocumentDropEvents(canAcceptDrop, onAddFiles, dragDepth, setDragActive, readFileDrag)
  }, [canAcceptDrop, onAddFiles, readFileDrag])

  const railItems = useMemo<ComposerRailItem[]>(() => attachments.map(attachment => ({
    id: attachment.id,
    attachment,
  })), [attachments])
  const renderRailItem = useCallback((item: ComposerRailItem) => (
    <ComposerRailCard
      attachment={item.attachment}
      uploads={uploads}
      t={t}
      uploadFailureText={uploadFailureText}
      onRemove={onRemoveAttachment}
      onRetry={onRetryFile}
      onOpenPreview={setPreview}
      copyFeedback={copyFeedback}
      onCopyImage={copyImage}
    />
  ), [copyFeedback, copyImage, onRemoveAttachment, onRetryFile, setPreview, t, uploadFailureText, uploads])

  return (
    <>
      {dragActive && (
        <DropOverlay
          Portal={Portal}
          disabled={!canAcceptDrop}
          labels={dropOverlayLabels(t, canAcceptDrop, dropLimits)}
        />
      )}
      {railItems.length > 0 && (
        <div className={css.rail}>
          <AttachmentRail
            items={railItems}
            labels={attachmentRailLabels(t)}
            renderItem={renderRailItem}
          />
        </div>
      )}
      {preview !== null && (
        <ImageLightbox
          src={preview.previewUrl}
          alt={preview.file.name || t('image.original')}
          labels={lightboxLabels(t)}
          onClose={closePreview}
        />
      )}
    </>
  )
}
