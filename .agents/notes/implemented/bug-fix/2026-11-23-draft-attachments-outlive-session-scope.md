# Agent Note: Draft attachments outlive the Session scope

Status: implemented

English | [中文](2026-11-23-draft-attachments-outlive-session-scope.zh.md)

## Problem

Adding an image or file to a Composer draft and switching to another conversation lost it. The draft text and its reference chips survived, because the per-Session Conversation store persists them, but the ordered attachment ids lived only in the `SessionInputShell`, which the `InputHub` disposes when the Session's client scope is released. Teardown also called `releaseDraftAttachment` for every id the draft held, so the registry deleted the descriptor and revoked the preview URL. Returning to the Session built a new shell that restored only the text.

Nothing in the draft rail could copy an image either: the thumbnail only opened the original-image lightbox.

## Decision

**The conversation registry owns a Session's draft attachments.** `ConversationController` records each live draft attachment's owning Session in draft order (`createDrafts`, `rebindDraftFiles`), and answers `draftAttachmentIds(sessionId)`. A Workspace transfer re-inserts the moved ids so the order follows the target draft.

**Scope teardown no longer releases a draft's attachments.** `InputHub` disposes the shell and leaves the registry entries in place; `SessionInputShell.dispose()` returns nothing. The next `shellFor` restores `draftAttachmentIds` after the persisted text, so a reopened Composer shows the same tiles in the same order. Attachments still leave the registry when the Host accepts the prompt, when the user removes them, or when the client unloads; background uploads keep running in the meantime, so a draft picked up later already has its receipt.

**A draft image tile copies its image to the clipboard.** The bottom-right control renders beside the existing remove control, follows the same hover, focus, and coarse-pointer visibility rule, and is withheld while the upload progress bar occupies that corner. It writes the draft's own `File` through `writeImageClipboard`, the PNG conversion that `ui-file-actions` now shares from `ui-primitives`, and shows a success or refusal glyph and localized label on the tile for 1.2 s.

## Alternatives considered

**Persist draft bytes in IndexedDB.** Surviving a page reload needs the bytes, and browser storage is the only place to keep them. Rejected for this change: it adds a second persistence mechanism with its own quota, eviction, and migration questions for a Composer draft that the Conversation store already treats as session-scoped text.

**Keep the shell alive instead of the attachments.** A shell owns a Lexical editor, scoped listeners, and a catalog subscription; retaining it past its Session scope would keep every Session's editor resident. Attachment descriptors and upload tasks are already client-wide, so the registry is the cheaper owner.

**Persist only the attachment ids in the Conversation store.** After a reload the ids resolve to nothing, and an id whose prompt was accepted while the user was away resolves to nothing immediately; the restored draft would then need pruning against the registry anyway. The registry answers both questions in one place.

**Copy the encoded original without conversion.** Browsers accept `image/png` clipboard items reliably and reject or ignore JPEG, WebP, and GIF ones, so drafts of those formats would fail to copy. The shared helper re-encodes them through a canvas.

## Consequences

- A draft's attachments, their `File` objects, and their preview URLs stay in memory until the prompt accepts them, the user removes them, or the client unloads. Sessions the user never returns to keep their draft attachments for the page lifetime, the same lifetime the persisted draft text already has; a reload still loses both.
- A background upload that finishes while the user is in another conversation keeps its receipt, so the restored tile is ready to send. A Host refusal keeps its reason and stays non-retryable.
- The restored draft can briefly show an attachment whose prompt a later settlement removes; the rail prunes ids the registry no longer resolves.
- The copy control needs the async Clipboard API (`ClipboardItem`) and clipboard permission. A refused write leaves the image in the draft and reports the refusal on the tile; a GIF draft is copied as its first frame.
