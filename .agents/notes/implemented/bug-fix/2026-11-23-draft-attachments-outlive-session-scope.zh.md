# Agent Note: Draft attachments outlive the Session scope

Status: implemented

[English](2026-11-23-draft-attachments-outlive-session-scope.md) | 中文

## Problem

把图片或文件加进 Composer 草稿后切换到别的会话，它们会丢失。草稿文字与引用胶囊能留下来，因为每个 Session 的 Conversation store 会持久化它们；但按顺序排列的附件 id 只存在于 `SessionInputShell` 中，而 Session 的客户端作用域释放时 `InputHub` 会销毁这个 shell。销毁过程还会对草稿持有的每个 id 调用 `releaseDraftAttachment`，于是 registry 删除描述符并撤销预览 URL。再次回到该 Session 时新建的 shell 只恢复文字。

草稿附件栏也无法复制图片：缩略图只能打开原图灯箱。

## Decision

**conversation registry 持有 Session 的草稿附件。** `ConversationController` 按草稿顺序记录每个存活草稿附件的所属 Session（`createDrafts`、`rebindDraftFiles`），并由 `draftAttachmentIds(sessionId)` 返回。Workspace 转移会重新插入被移动的 id，使顺序跟随目标草稿。

**作用域销毁不再释放草稿附件。** `InputHub` 销毁 shell 但保留 registry 条目；`SessionInputShell.dispose()` 不再返回 id。下一次 `shellFor` 在持久化文字之后恢复 `draftAttachmentIds`，重新打开的 Composer 因此按原顺序显示同样的条目。附件仍会在 Host 接收提示词、用户移除或客户端卸载时离开 registry；在此期间后台上传继续运行，稍后继续编辑的草稿已经带有回执。

**草稿图片条目可把图片复制到剪贴板。** 右下角控件与现有移除控件并列，遵循同样的悬停、聚焦与粗指针可见规则，并在上传进度条占用该角落时隐藏。它通过 `writeImageClipboard` 写入草稿自己的 `File`，该函数是 `ui-file-actions` 现在从 `ui-primitives` 共用的 PNG 转换，并在条目上显示 1.2 秒的成功或失败图标及本地化标签。

## Alternatives considered

**把草稿字节持久化到 IndexedDB。** 要跨页面刷新保留就必须保存字节，而浏览器存储是唯一去处。本次未采纳：这会为 Composer 草稿引入第二套持久化机制，并自带配额、淘汰与迁移问题，而 Conversation store 已把草稿视为会话作用域的文字。

**保留 shell 而不是附件。** 一个 shell 拥有 Lexical 编辑器、作用域监听和目录订阅；在其 Session 作用域之后继续保留它，会让每个 Session 的编辑器常驻。附件描述符与上传任务本来就是客户端级的，因此 registry 是更便宜的持有者。

**只在 Conversation store 中持久化附件 id。** 刷新后这些 id 无法解析；如果提示词在用户离开期间被接收，该 id 会立即失效；恢复的草稿无论如何都要按 registry 裁剪。registry 在一处同时回答这两个问题。

**直接复制编码后的原始字节、不做转换。** 浏览器可靠接受 `image/png` 剪贴板内容，而对 JPEG、WebP、GIF 会拒绝或忽略，因此这些格式的草稿会复制失败。共享助手通过 canvas 重新编码。

## Consequences

- 草稿附件及其 `File` 对象、预览 URL 会一直留在内存中，直到提示词被接收、用户移除或客户端卸载。用户不再回去的 Session 会把草稿附件保留到页面生命周期结束，这与已持久化的草稿文字寿命相同；刷新后两者仍会丢失。
- 用户在别的会话时完成的后台上传会保留回执，恢复的条目因此可以直接发送。Host 拒绝会保留原因并保持不可重试。
- 恢复的草稿可能短暂显示一个随后被结算移除的附件；附件栏会裁剪 registry 已无法解析的 id。
- 复制控件依赖异步 Clipboard API（`ClipboardItem`）与剪贴板权限。写入被拒绝时图片留在草稿中，并在条目上报告失败；GIF 草稿按第一帧复制。
