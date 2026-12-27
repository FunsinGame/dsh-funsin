/**
 * The current Workspace's Session list, filling the sidebar shell's
 * `sidebar.workspaces` hole: section header (current Workspace title with its
 * Edit workspace verb, registered header actions, search, view options), the
 * animated flat Session list of that one Workspace, the search body, and the
 * shared Workspace delete dialog.
 *
 * The tab strip (`shell.workspace.tabs`) owns the Workspace inventory —
 * switching, ordering, closing, adding. This region therefore lists only
 * Sessions accounted to the current Workspace: it never renders a Workspace
 * group, an ungrouped bucket, or a Workspace drag. Session rows keep their
 * manual order per Workspace account, their five-row watermark with its
 * attention-based raise, their drag reordering, their context-menu trigger,
 * the `sidebar.workspaces.session.row.action` hover buttons, and the leading,
 * trailing, and hover seats they render through this entry's `renderSlot`.
 * Search stays registry-wide: it is the one route to a Session outside the
 * current Workspace, and each result names its Workspace.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import clsx from 'clsx'
import { WorkspaceDialogs } from './WorkspaceDialogs.tsx'
import {
  AnimatedRows, HoverCardGroup, IconArchiveCheckOutlineRegular, IconArchiveOffOutlineRegular, IconArchiveOutlineRegular,
  IconChevronsUpDownOutlineRegular, IconClockOutlineRegular, IconCloseFillRegular, IconEditOutlineRegular,
  IconEllipsisOutlineRegular, IconQueueOutlineRegular, IconSearchOutlineRegular, IconSlidersTwoOutlineRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  SessionListState, SessionSearchArchived, SessionSearchFrame, SessionSearchItem,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import type { ArchivedFilter, SessionNode, SessionOrderBy, SessionRowState } from '../tree.ts'
import {
  currentRowSessionId, deriveFlat, deriveSearchResults, matchSessionMetadata, newSessionId, orderByRecency, pinNewSession,
  reconcileManualOrder, sessionSearchIndex,
} from '../tree.ts'
import { SearchResultItem } from './SearchResultItem.tsx'
import { SessionNodeItem } from './Rows.tsx'
import { WorkspacePickFlow, type WorkspacePickFlowHandle } from '../WorkspacePicker.tsx'
import css from './WorkspaceBrowser.module.css'

/** Pause between the latest keystroke and a Host content-search request. */
const SEARCH_DEBOUNCE_MS = 150
/** `session.searchStream` wire bound, measured in JavaScript UTF-16 code units. */
const SEARCH_QUERY_MAX_CODE_UNITS = 500
/** Visible Session rows while no Session raises the watermark. */
const SESSION_WATERMARK_BASE = 5
/** Highest watermark that attention-bearing Sessions raise automatically; Show more and search reveals may exceed it. */
const SESSION_WATERMARK_AUTO_MAX = 50

/** Show the first `watermark` rows, in list order. */
function watermarkRows(sessions: readonly SessionNode[], watermark: number): {
  rows: readonly SessionNode[]
  hiddenCount: number
} {
  let count = 0
  const rows = sessions.filter((session) => {
    if (session.blank) return true
    count += 1
    return count <= watermark
  })
  return { rows, hiddenCount: sessions.length - rows.length }
}

/**
 * Smallest watermark that covers every row within the automatic maximum that is running, has a running
 * child, awaits the user, carries an unread completion, or is current, and the reveal target at any position.
 */
function requiredWatermark(
  sessions: readonly SessionNode[],
  current: SessionId | undefined,
  revealSessionId: SessionId | undefined,
): number {
  let index = 0
  let required = 0
  for (const session of sessions) {
    if (session.blank) continue
    index += 1
    const attention = index <= SESSION_WATERMARK_AUTO_MAX && (
      session.running || session.runningSubagentCount > 0 || session.pendingInteraction !== undefined
      || session.completed || session.id === current
    )
    if (attention || session.id === revealSessionId) required = index
  }
  return required
}

/** Keep controlled input and RPC payload inside the session.search wire contract. */
function sanitizeSearchQuery(value: string): string {
  const withoutNul = value.replaceAll('\0', '')
  if (withoutNul.length <= SEARCH_QUERY_MAX_CODE_UNITS) return withoutNul
  let end = SEARCH_QUERY_MAX_CODE_UNITS
  const last = withoutNul.charCodeAt(end - 1)
  const next = withoutNul.charCodeAt(end)
  if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end--
  return withoutNul.slice(0, end)
}

/** The hidden add flow renders no directory-flow body; its menu never opens. */
const renderNoDirectoryFlow = (): null => null

/** Which archived Sessions the Host search returns under each sidebar archived filter. */
const ARCHIVED_SEARCH: Record<ArchivedFilter, SessionSearchArchived> = { default: 'exclude', show: 'include', only: 'only' }

/**
 * Accept the native drag at document level while a row drag is active: row
 * hover still owns the insertion marker, and releasing outside the list must
 * not be rendered as a rejected drop before dragend commits that last marker.
 */
function useNativeDragAcceptance(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const acceptDrag = (event: DragEvent): void => {
      event.preventDefault()
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
    }
    const acceptDrop = (event: DragEvent): void => { event.preventDefault() }
    document.addEventListener('dragover', acceptDrag)
    document.addEventListener('drop', acceptDrop)
    return () => {
      document.removeEventListener('dragover', acceptDrag)
      document.removeEventListener('drop', acceptDrop)
    }
  }, [active])
}

/** Ordering and archived-filter menu for the one current Workspace. */
function ViewOptionsMenu({ orderBy, archivedFilter, onOrderPick, onArchivedFilterPick, t }: {
  orderBy: SessionOrderBy
  archivedFilter: ArchivedFilter
  onOrderPick: (mode: SessionOrderBy) => void
  onArchivedFilterPick: (filter: ArchivedFilter) => void
  t: WorkspaceBrowserProps['t']
}) {
  const [open, setOpen] = useState(false)
  const closeOptions = useCallback((): void => { setOpen(false) }, [])
  const handleSelect = useCallback((id: string): void => {
    if (id === 'manual' || id === 'updated') onOrderPick(id)
    else if (id === 'hide-archived') onArchivedFilterPick('default')
    else if (id === 'show-archived') onArchivedFilterPick('show')
    else if (id === 'only-archived') onArchivedFilterPick('only')
    setOpen(false)
  }, [onOrderPick, onArchivedFilterPick])
  return (
    <Menu
      open={open}
      onClose={closeOptions}
      items={[
        { type: 'label' as const, id: 'order-by', text: t('orderBy.label') },
        { id: 'manual', label: t('orderBy.manual'), icon: <IconChevronsUpDownOutlineRegular /> },
        { id: 'updated', label: t('orderBy.updated'), icon: <IconClockOutlineRegular /> },
        { type: 'separator' as const, id: 'archived-filter-separator' },
        { type: 'label' as const, id: 'filter-by', text: t('filterBy.label') },
        { id: 'hide-archived', label: t('viewOptions.hideArchived'), icon: <IconArchiveOffOutlineRegular /> },
        { id: 'show-archived', label: t('viewOptions.showArchived'), icon: <IconQueueOutlineRegular /> },
        { id: 'only-archived', label: t('viewOptions.onlyArchived'), icon: <IconArchiveCheckOutlineRegular /> },
      ]}
      selectedIds={[
        orderBy,
        { default: 'hide-archived', show: 'show-archived', only: 'only-archived' }[archivedFilter],
      ]}
      onSelect={handleSelect}
      align="end"
      dense
      listClassName={css.viewOptionsMenu}
      // Portal: the section header clips overflow, so an in-place list would
      // be cut off at the header's bounds.
      portal
      anchor={(
        <Tooltip label={t('viewOptions.label')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={clsx(css.iconButton, css.wide)}
            aria-label={t('viewOptions.label')}
            onClick={() => { setOpen(v => !v) }}
          >
            <IconSlidersTwoOutlineRegular />
          </button>
        </Tooltip>
      )}
    />
  )
}

/** The list-empty placeholder — a glyph over the text; the archived-only view names its filter and offers the way back. */
function EmptySessions({ rowState, onLeaveArchivedOnly, t }: {
  rowState: SessionRowState
  onLeaveArchivedOnly: () => void
  t: WorkspaceBrowserProps['t']
}) {
  const archivedOnly = rowState.archivedFilter === 'only'
  return (
    <div className={css.emptyState} data-row-key="empty">
      {archivedOnly ? <IconArchiveOutlineRegular size={24} /> : <IconQueueOutlineRegular size={24} />}
      <div>{archivedOnly ? t('empty.noneArchived') : t('empty.none')}</div>
      {archivedOnly && (
        <button type="button" className={css.emptyAction} onClick={onLeaveArchivedOnly}>
          {t('empty.viewOthers')}
        </button>
      )}
    </div>
  )
}

/** In-flight row drag: source identity plus the current insert marker. */
interface DragState {
  sessionId: SessionNode['id']
  /** Source row was pinned at drag start; drop targets share the pinned block. */
  pinned: boolean
  /** Row the marker sits on and which half (insert above/below it). */
  over: { id: SessionNode['id']; half: 'before' | 'after' } | null
}

/** Apply a visible drop to the complete account without removing hidden members. */
function sessionDragOrder(
  order: readonly SessionId[],
  rows: readonly SessionNode[],
  drag: DragState,
  over: NonNullable<DragState['over']>,
): SessionId[] | undefined {
  const source = rows.find(row => row.id === drag.sessionId)
  const target = rows.find(row => row.id === over.id)
  if (source === undefined || target === undefined || source.blank
    || source.pinned !== drag.pinned || target.pinned !== drag.pinned
    || source.id === target.id || !order.includes(source.id)) return
  const section = rows.filter(row => row.pinned === drag.pinned)
  const sourceIndex = section.findIndex(row => row.id === source.id)
  const withoutSource = section.filter(row => row.id !== source.id)
  const insertAt = withoutSource.findIndex(row => row.id === target.id) + (over.half === 'after' ? 1 : 0)
  if (insertAt === sourceIndex) return
  const next = order.filter(id => id !== source.id)
  const targetIndex = next.indexOf(target.id)
  if (targetIndex === -1) return
  next.splice(targetIndex + (over.half === 'after' ? 1 : 0), 0, source.id)
  return pinNewSession(next, rows.find(row => row.blank)?.id)
}

/** The scrolling Session list of the current Workspace; unmounting drops the watermarks. */
function SessionList({
  list, sessionIds, rowState, onLeaveArchivedOnly, useSessionStatus, current,
  open, onSessionRenameRequest, setSessionOrder, revealSessionId, onSessionRevealed,
  renderSlot, renderFactorySlot, useContextMenuOpener, useContextMenu, useSessionAccess, home,
  animationResetKey, ready, t,
}: Pick<
  WorkspaceBrowserProps,
  'useSessionStatus' | 'open' | 'renderSlot' | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'
  | 'useSessionAccess' | 't'
> & {
  /** Always-mounted Session list snapshot. */
  list: SessionListState
  /** Current Workspace membership in the selected order, including hidden archives. */
  sessionIds: readonly SessionId[]
  /** Registry-global pin and archive sets plus the archived-visibility choice. */
  rowState: SessionRowState
  /** Switch the archived filter back to the default hide-archived view. */
  onLeaveArchivedOnly: () => void
  /** Selected main Session, or undefined while a panel or no Session is current. */
  current: SessionId | undefined
  /** Open a Session row. */
  open: (sessionId: SessionId) => void
  /** Open the browser-owned rename dialog for a Session row. */
  onSessionRenameRequest: (sessionId: SessionId, currentTitle: string) => void
  /** Save a drag order and select Manual. */
  setSessionOrder: (order: readonly string[]) => void
  /** Host account home; POSIX home-rooted hover paths display as `~`. */
  home?: string | undefined
  /** One Session chosen from search that must be exposed and scrolled into view. */
  revealSessionId?: SessionId | undefined
  /** Acknowledge that the chosen Session row has been revealed. */
  onSessionRevealed: (sessionId: SessionId) => void
  /** View changes replace the view without row motion. */
  animationResetKey: string
  /** The Workspace baseline and Session list are both settled. */
  ready: boolean
}) {
  const statuses = useSessionStatus(s => s)
  const [storedWatermark, setStoredWatermark] = useState(SESSION_WATERMARK_BASE)
  const [watermarkMotionKey, setWatermarkMotionKey] = useState(0)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dropCommitted = useRef(false)
  useNativeDragAcceptance(drag !== null)
  const rows = useMemo(
    () => deriveFlat(list, sessionIds, rowState, statuses),
    [list, sessionIds, rowState, statuses],
  )
  // Raising during render keeps the watermark monotonic without committing a lower frame first.
  const baseline = Math.max(SESSION_WATERMARK_BASE, requiredWatermark(rows, current, revealSessionId))
  const watermark = Math.max(storedWatermark, baseline)
  if (watermark !== storedWatermark) setStoredWatermark(watermark)
  const visible = watermarkRows(rows, watermark)
  // The control stays mounted while the baseline itself folds rows: it is the
  // only way back from an expanded view.
  const collapsible = watermarkRows(rows, baseline).hiddenCount > 0
  const expanded = visible.hiddenCount === 0
  const now = Date.now()

  const commitDrag = (activeDrag: DragState, over: NonNullable<DragState['over']>): void => {
    if (dropCommitted.current) return
    dropCommitted.current = true
    setDrag(null)
    const renderedSessions = watermarkRows(rows, watermark).rows
    const nextOrder = sessionDragOrder(sessionIds, renderedSessions, activeDrag, over)
    if (nextOrder !== undefined) setSessionOrder(nextOrder)
  }
  const handleReveal = useCallback((): void => {
    if (revealSessionId !== undefined) onSessionRevealed(revealSessionId)
  }, [onSessionRevealed, revealSessionId])

  return (
    <HoverCardGroup className={clsx(css.treeBody, css.wide)}>
      <AnimatedRows
        className={clsx(css.list, css.flatList)}
        label={t('section.sessions')}
        rowKeys={rows.length === 0 ? ['empty'] : visible.rows.map(row => `session:${row.id}`)}
        ready={ready && drag === null}
        resetKey={JSON.stringify([animationResetKey, watermarkMotionKey])}
      >
        {rows.length === 0 && (
          <EmptySessions rowState={rowState} onLeaveArchivedOnly={onLeaveArchivedOnly} t={t} />
        )}
        {visible.rows.map((node) => {
          const active = drag !== null && drag.pinned === node.pinned
          const normalizeHalf = (half: 'before' | 'after'): 'before' | 'after' =>
            node.blank ? 'after' : half

          return (
            <SessionNodeItem
              key={node.id}
              node={node}
              currentId={current}
              now={now}
              onOpen={open}
              onRenameRequest={onSessionRenameRequest}
              renderSlot={renderSlot}
              renderFactorySlot={renderFactorySlot}
              useContextMenuOpener={useContextMenuOpener}
              useContextMenu={useContextMenu}
              useSessionAccess={useSessionAccess}
              home={home}
              onReveal={node.id === revealSessionId ? handleReveal : undefined}
              drag={{
                start: () => {
                  dropCommitted.current = false
                  setDrag({ sessionId: node.id, pinned: node.pinned, over: null })
                },
                active,
                marker: active && drag.over?.id === node.id ? drag.over.half : null,
                hover: (half) => {
                  setDrag(current => current === null ? current : {
                    ...current, over: { id: node.id, half: normalizeHalf(half) },
                  })
                },
                drop: (half) => {
                  /* v8 ignore next -- narrowing guard: Rows gates drop on `active`, which is false while the drag state is null. */
                  if (drag === null) return
                  commitDrag(drag, { id: node.id, half: normalizeHalf(half) })
                },
                end: (claimed) => {
                  if (!claimed && drag?.over !== null && drag?.over !== undefined) commitDrag(drag, drag.over)
                  else setDrag(null)
                  dropCommitted.current = false
                },
              }}
              t={t}
            />
          )
        })}
        {collapsible && (
          <button
            type="button"
            className={css.sessionOverflowButton}
            data-row-key="overflow"
            aria-expanded={expanded}
            onClick={() => {
              if (expanded) {
                setStoredWatermark(baseline)
                setWatermarkMotionKey(key => key + 1)
                return
              }
              setStoredWatermark(visible.hiddenCount <= SESSION_WATERMARK_BASE ? Infinity : watermark + SESSION_WATERMARK_BASE)
              setWatermarkMotionKey(key => key + 1)
            }}
          >
            {expanded
              ? t('sessions.collapse')
              : t('sessions.expand', { n: visible.hiddenCount })}
          </button>
        )}
      </AnimatedRows>
      <span className={css.fade} />
    </HoverCardGroup>
  )
}

interface RemoteSearchState {
  query: string
  /** `loading` may already carry the hits streamed so far. */
  status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'
  items: readonly SessionSearchItem[]
  hasMore: boolean
  progress?: Extract<SessionSearchFrame, { type: 'done' }>['progress']
  /** Whether the Host search covered all searchable history. */
  complete: boolean
}

/** Flat search body: local metadata matches plus the current Host result page. */
function SearchResults({
  useSessions,
  useSessionStatus,
  open,
  onUnarchive,
  workspaces,
  archivedSessionIds,
  archivedFilter,
  query,
  remote,
  resultLimit,
  showMore,
  usePanelInfo,
  useSessionAccess,
  renderSlot,
  home,
  t,
}: Pick<WorkspaceBrowserProps, 'useSessions' | 'useSessionStatus' | 'open' | 't' | 'usePanelInfo' | 'useSessionAccess' | 'renderSlot'> & {
  /** Host account home for POSIX hover-path abbreviation. */
  home?: string | undefined
  workspaces: readonly WorkspaceView[]
  archivedSessionIds: readonly SessionNode['id'][]
  /** Search matches follow the archived filter selected for the list. */
  archivedFilter: ArchivedFilter
  /** Unarchive an archived result row in place. */
  onUnarchive: (id: SessionNode['id']) => void
  query: string
  remote: RemoteSearchState
  resultLimit: number
  /** Reveal the next page; activating More or scrolling the list area to its bottom calls this. */
  showMore: () => void
}) {
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const list = useSessions(s => s)
  const statuses = useSessionStatus(s => s)
  const currentRemote: RemoteSearchState = remote.query === query
    ? remote
    : { query, status: 'loading' as const, items: [], hasMore: false, complete: true }
  // The Session list republishes while replies run; each republish updates the
  // previous index so unchanged titles, labels, and ids keep their preparation.
  const [built, setBuilt] = useState(() => ({
    list, workspaces, archivedSessionIds, archivedFilter,
    index: sessionSearchIndex(list, workspaces, archivedSessionIds, archivedFilter),
  }))
  let index = built.index
  if (built.list !== list || built.workspaces !== workspaces
    || built.archivedSessionIds !== archivedSessionIds || built.archivedFilter !== archivedFilter) {
    index = sessionSearchIndex(list, workspaces, archivedSessionIds, archivedFilter, built.index)
    setBuilt({ list, workspaces, archivedSessionIds, archivedFilter, index })
  }
  const local = useMemo(() => matchSessionMetadata(index, query), [index, query])
  const results = useMemo(
    () => deriveSearchResults(local, statuses, currentRemote, resultLimit),
    [local, statuses, currentRemote, resultLimit],
  )
  const now = Date.now()
  const loading = currentRemote.status === 'loading'
  const indexing = !currentRemote.complete && (currentRemote.progress?.state ?? 'indexing') === 'indexing'
  const skeleton = (loading || indexing || results.hasMore) && (
    <span className={css.skeletonRow} aria-hidden="true">
      <span className={css.skeletonDot} />
      <span className={css.skeletonBars}>
        <span className={css.skeletonBar} />
        <span className={clsx(css.skeletonBar, css.skeletonBarWide)} />
      </span>
    </span>
  )
  const currentId = panelActive
    ? undefined
    : currentRowSessionId(list)
  const more = useRef<HTMLButtonElement>(null)
  const moreShown = !loading && results.hasMore
  // Scrolling the list area to its bottom reveals the next page. Only a scroll counts, so More that shows on a short
  // first page waits for an activation. Focusing More scrolls it just into view, which can reach the bottom, so no
  // scroll loads a page while More has focus; its activation does.
  useEffect(() => {
    if (!moreShown) return
    const area = more.current?.closest('[data-sidebar-list-area]')
    /* v8 ignore next -- React attaches More before this effect runs, and search results render inside the list area. */
    if (area == null) return
    const reachBottom = (): void => {
      if (area.ownerDocument.activeElement === more.current) return
      if (area.scrollTop > 0 && Math.ceil(area.scrollTop + area.clientHeight) >= area.scrollHeight) showMore()
    }
    area.addEventListener('scroll', reachBottom, { passive: true })
    return () => { area.removeEventListener('scroll', reachBottom) }
  }, [moreShown, showMore])

  return (
    <div className={clsx(css.treeBody, css.wide)}>
      <div className={css.list}>
        <div className={css.searchTree} role="tree" aria-label={t('search.results.aria')}>
          {results.items.map(result => (
            <SearchResultItem
              key={result.id}
              result={result}
              query={query}
              currentId={currentId}
              onOpen={open}
              onUnarchive={onUnarchive}
              useSessionAccess={useSessionAccess}
              now={now}
              renderSlot={renderSlot}
              home={home}
              t={t}
            />
          ))}
        </div>
        {moreShown ? (
          <button ref={more} type="button" className={css.searchMore} aria-label={t('search.more')} onClick={showMore}>
            <span className={css.skeletonPulse}>{skeleton}</span>
          </button>
        ) : skeleton && (
          <div role="status" className={clsx(css.searchTail, css.skeletonPulse)} aria-label={t('search.pending')}>
            {skeleton}
            {results.items.length === 0 && skeleton}
          </div>
        )}
        {!skeleton && results.items.length === 0 && currentRemote.status === 'unavailable' && (
          <div className={css.empty}>{t('search.metadataOnly')}</div>
        )}
        {!skeleton && results.items.length === 0 && (currentRemote.status === 'ready' || currentRemote.status === 'error') && (
          <div className={css.empty}>{t('search.noMatches')}</div>
        )}
      </div>
    </div>
  )
}

/**
 * Render the current Workspace's Session list.
 * @param props - composed slot props (shell owner share + store + injected actions + locale seat).
 * @returns the region element tree.
 */
export function WorkspaceBrowser({
  wide,
  collapsed,
  usePanelInfo,
  expandSidebar,
  useSectionScroller,
  useSessions,
  useSessionStatus,
  useSessionAccess,
  useWorkspaces,
  useCurrentWorkspace,
  useStore,
  useHostInfo,
  useWorkspaceActionRequest,
  actions,
  settleWorkspaceAction,
  editProject,
  startSession,
  open,
  requestSessionRename,
  notifyArchivedNotOpenable,
  deleteWorkspace,
  unarchiveSession,
  searchSessions,
  searchResultLimit,
  useWorkspaceShortcuts,
  useShortcuts,
  requestSearch,
  closeAddWorkspace,
  setDirectoryBusy,
  useDirectoryFlow,
  useHeaderActionCount,
  useSearchRetryMs,
  useSearchRetryMaxMs,
  createWorkspace,
  renderSlot,
  renderFactorySlot,
  useContextMenuOpener,
  useContextMenu,
  t,
}: WorkspaceBrowserProps) {
  const shortcuts = useShortcuts(rows => rows)
  const searchShortcut = shortcuts.find(row => row.id === 'session.search')
  const shortcutState = useWorkspaceShortcuts(state => state)
  const home = useHostInfo(info => info.home)
  const searchRetryMs = useSearchRetryMs(ms => ms)
  const searchRetryMaxMs = useSearchRetryMaxMs(ms => ms)
  const headerActionCount = useHeaderActionCount(count => count)
  // The list area is this section's own vertical scroller; the sidebar hands
  // wheel scrolling over its viewport to it once the navigation has moved away.
  const { bindScrollerRef } = useSectionScroller()
  // Ordering remains live while the rail or search replaces the list body.
  const list = useSessions(state => state)
  const storedWorkspaces = useWorkspaces(state => state.items)
  const currentWorkspaceId = useCurrentWorkspace(id => id)
  // The resolved name, not `t`, is the memo dependency: the bound seat keeps
  // its identity across a language switch.
  const defaultWorkspaceName = t('workspace.defaultName')
  const currentWorkspace = useMemo(() => {
    const workspace = storedWorkspaces.find(item => item.workspaceId === currentWorkspaceId)
    return workspace === undefined
      ? undefined
      : {
        ...workspace,
        title: workspaceDisplayTitle(workspace.title, defaultWorkspaceName),
      }
  }, [storedWorkspaces, currentWorkspaceId, defaultWorkspaceName])
  const workspacePhase = useWorkspaces(state => state.phase)
  const workspaceStreamState = useWorkspaces(state => state.state)
  const archivedSessionIds = useWorkspaces(state => state.archivedSessionIds)
  const pinnedSessionIds = useWorkspaces(state => state.pinnedSessionIds)
  const orderBy = useStore(s => s.orderBy)
  // Persisted view blobs written before the archived filter existed rehydrate
  // without the field; they read as the default hide-archived view.
  const archivedFilter = useStore(s => s.archivedFilter ?? 'default')
  const sessionOrderByAccount = useStore(s => s.sessionOrderByAccount)
  // Archived sessions are not openable: the row stays visible under the
  // filter but a click explains instead of navigating.
  const guardedOpen = useCallback((sessionId: SessionId): void => {
    if (archivedSessionIds.includes(sessionId)) {
      notifyArchivedNotOpenable()
      return
    }
    open(sessionId)
  }, [archivedSessionIds, notifyArchivedNotOpenable, open])
  const leaveArchivedOnly = useCallback((): void => { actions.setArchivedFilter('default') }, [actions])
  const workspaceReady = workspacePhase === 'ready' && workspaceStreamState !== 'loading'
  const mainSessionId = currentRowSessionId(list)
  const orderState = useMemo(
    () => ({ pinnedSessionIds, archivedSessionIds }),
    [archivedSessionIds, pinnedSessionIds],
  )
  const rowState = useMemo<SessionRowState>(
    () => ({ ...orderState, archivedFilter }),
    [orderState, archivedFilter],
  )
  const memberIds = useMemo(
    () => currentWorkspace?.sessionIds ?? [],
    [currentWorkspace],
  )
  const accountKey = currentWorkspace?.workspaceId
  const newSession = useMemo(
    () => newSessionId(list, memberIds, mainSessionId, archivedSessionIds),
    [archivedSessionIds, list, mainSessionId, memberIds],
  )
  const orderedSessionIds = useMemo(() => {
    const baseOrder = orderBy === 'updated'
      ? orderByRecency(memberIds, list.byId)
      : reconcileManualOrder(
        memberIds,
        accountKey === undefined ? undefined : sessionOrderByAccount[accountKey],
        list.byId,
        orderState,
      )
    return pinNewSession(baseOrder, newSession)
  }, [accountKey, list.byId, memberIds, newSession, orderBy, orderState, sessionOrderByAccount])
  const activeSessionOrders = useMemo<Readonly<Record<string, readonly SessionId[]>>>(
    () => (accountKey === undefined ? {} : { [accountKey]: orderedSessionIds }),
    [accountKey, orderedSessionIds],
  )
  useEffect(() => {
    if (accountKey === undefined) return
    actions.retainAccountKeys([accountKey])
  }, [accountKey, actions.retainAccountKeys])
  useEffect(() => {
    if (list.phase !== 'ready' || !workspaceReady || orderBy !== 'manual' || newSession === undefined) return
    // A first prompt can end blank pinning before the Workspace baseline arrives.
    // Preserve saved members until that baseline can establish departures.
    const saved = accountKey === undefined ? [] : sessionOrderByAccount[accountKey] ?? []
    if (orderedSessionIds[0] !== newSession || saved[0] === newSession) return
    actions.syncSessionOrders({
      ...activeSessionOrders,
      [accountKey ?? '']: [newSession, ...saved.filter(id => id !== newSession)],
    })
  }, [
    actions.syncSessionOrders,
    accountKey,
    activeSessionOrders,
    newSession,
    list.phase,
    orderedSessionIds,
    orderBy,
    sessionOrderByAccount,
    workspaceReady,
  ])
  const saveSessionOrder = useCallback((order: readonly string[]): void => {
    actions.setSessionOrder(accountKey ?? '', order, activeSessionOrders)
  }, [accountKey, actions, activeSessionOrders])
  // The query outlives the tree and the input (both wide-only) so collapsing
  // does not silently drop an in-progress filter.
  const [query, setQuery] = useState('')
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [searchSpacingMotionEnabled, setSearchSpacingMotionEnabled] = useState(false)
  const [lastSearchRequest, setLastSearchRequest] = useState(0)
  // Search state must commit before the effect expands the shell's external store.
  if (lastSearchRequest !== shortcutState.searchRequest) {
    setLastSearchRequest(shortcutState.searchRequest)
    if (shortcutState.searchRequest !== 0) {
      setSearchExpanded(true)
      setSearchSpacingMotionEnabled(wide)
    }
  }
  // Search gestures animate spacing; entering wide layout from the rail lands at its final geometry.
  if (!wide && searchSpacingMotionEnabled) setSearchSpacingMotionEnabled(false)
  const changeSearchExpanded = useCallback((expanded: boolean): void => {
    setSearchSpacingMotionEnabled(wide)
    setSearchExpanded(expanded)
  }, [wide])
  const [revealSessionId, setRevealSessionId] = useState<SessionId | undefined>(undefined)
  const normalizedQuery = sanitizeSearchQuery(query).trim()
  const [remoteSearch, setRemoteSearch] = useState<RemoteSearchState>({
    query: '',
    status: 'idle',
    items: [],
    hasMore: false,
    complete: true,
  })
  const searchRoot = useRef<HTMLDivElement | null>(null)
  const searchInput = useRef<HTMLInputElement | null>(null)
  // The list area is this section's own vertical scroller; the sidebar hands wheel
  // scrolling over its viewport to it once the navigation has moved away.
  const focusSearch = useCallback(() => {
    searchInput.current?.focus({ preventScroll: true })
  }, [])
  const anchorRef = useRef<HTMLButtonElement>(null)
  const pickFlow = useRef<WorkspacePickFlowHandle>(null)
  // The flow below adopts a header action's directory as it adopts one of its own picks. An action that answers
  // after this region is gone finds no flow and adds nothing.
  const addWorkspace = useCallback(async (path: string): Promise<boolean> => await pickFlow.current?.adopt(path) ?? false, [])

  const openSearchResult = useCallback((sessionId: SessionId): void => {
    if (archivedSessionIds.includes(sessionId)) {
      notifyArchivedNotOpenable()
      return
    }
    setRevealSessionId(sessionId)
    setQuery('')
    changeSearchExpanded(false)
    open(sessionId)
  }, [archivedSessionIds, changeSearchExpanded, notifyArchivedNotOpenable, open])
  const acknowledgeSessionReveal = useCallback((sessionId: SessionId): void => {
    setRevealSessionId(current => current === sessionId ? undefined : current)
  }, [])
  useEffect(() => {
    if (normalizedQuery !== '') setRevealSessionId(undefined)
  }, [normalizedQuery])

  // Search takes focus once per opening or shortcut request, including after a hidden sidebar opens for it.
  // Reopening a drawer whose search stayed expanded leaves focus where the drawer puts it.
  const searchFocusPending = useRef(false)
  useEffect(() => {
    searchFocusPending.current = searchExpanded
  }, [searchExpanded])
  useEffect(() => {
    if (shortcutState.searchRequest === 0) return
    closeAddWorkspace()
    if (!wide || searchInput.current?.closest('[inert]')) {
      searchFocusPending.current = true
      expandSidebar()
    } else focusSearch()
  }, [shortcutState.searchRequest, focusSearch])

  useEffect(() => {
    if (!wide || collapsed || !searchExpanded || !searchFocusPending.current) return
    searchFocusPending.current = false
    focusSearch()
  }, [wide, collapsed, searchExpanded, focusSearch])

  // A rail click can mount this listener during its bubble phase. Capture starts
  // with the next click, so only a subsequent outside gesture dismisses search.
  useEffect(() => {
    if (!wide || !searchExpanded) return
    const onClick = (event: MouseEvent): void => {
      if (searchRoot.current?.contains(event.target as Node) === true) return
      searchInput.current?.blur()
      if (normalizedQuery !== '') return
      changeSearchExpanded(false)
    }
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('click', onClick, true) }
  }, [normalizedQuery, wide, searchExpanded, changeSearchExpanded])

  const archivedSearch = ARCHIVED_SEARCH[archivedFilter]
  // The Host filters archived Sessions when the search starts, so a changed archive set searches again unless
  // archived Sessions are included either way.
  const searchedArchive = archivedSearch === 'include' ? undefined : archivedSessionIds
  const scope = useMemo(() => ({ normalizedQuery, archivedSearch, searchedArchive, collapsed }),
    [normalizedQuery, archivedSearch, searchedArchive, collapsed])
  const [page, setPage] = useState<{
    scope: typeof scope
    limit: number
    before?: readonly SessionSearchItem[] | undefined
  }>({ scope, limit: searchResultLimit })
  if (page.scope !== scope) setPage({ scope, limit: searchResultLimit })
  const { before } = page
  const showMore = useCallback(() => {
    const fetch = remoteSearch.hasMore && remoteSearch.items.length <= page.limit
    setPage({ scope, limit: page.limit + searchResultLimit, before: fetch ? remoteSearch.items : before })
  }, [scope, page.limit, searchResultLimit, before, remoteSearch])
  useEffect(() => {
    if (collapsed || normalizedQuery === '') {
      setRemoteSearch({ query: '', status: 'idle', items: [], hasMore: false, complete: true })
      return
    }
    const controller = new AbortController()
    const base = { query: normalizedQuery }
    const expanded = before !== undefined
    setRemoteSearch(previous => expanded
      ? { ...previous, status: 'loading' }
      : { ...base, status: 'loading', items: [], hasMore: false, complete: true })
    // Keep earlier pages in place. Refresh only the active window while indexing catches up.
    const seen = before?.map(item => item.sessionId)
    let windowItems: readonly SessionSearchItem[] = []
    const run = async (refresh: boolean): Promise<boolean> => {
      const fresh = new Map<SessionId, SessionSearchItem>()
      const frames = searchSessions({
        ...base, archived: archivedSearch,
        ...seen ? { expanded: true, seen } : {},
        ...refresh || expanded ? { continuation: true } : {},
      }, controller.signal)
      for await (const frame of frames) {
        if (controller.signal.aborted) return true
        if (frame.type === 'matches') {
          for (const item of frame.items) fresh.set(item.sessionId, item)
          if (!refresh && !expanded) {
            setRemoteSearch({ ...base, status: 'loading', items: [...fresh.values()], hasMore: false, complete: true })
          }
        } else {
          const retained: SessionSearchItem[] = []
          for (const item of windowItems) {
            const updated = fresh.get(item.sessionId)
            if (updated) {
              retained.push(updated)
              fresh.delete(item.sessionId)
            }
          }
          windowItems = [...retained, ...fresh.values()]
          setRemoteSearch({
            ...base, status: frame.available ? 'ready' : 'unavailable', items: [...(before ?? []), ...windowItems],
            complete: frame.complete, progress: frame.progress, hasMore: frame.hasMore && windowItems.length > 0,
          })
          return frame.complete || (frame.progress !== undefined && frame.progress.state !== 'indexing')
        }
      }
      return true
    }
    let timer = 0
    // An incomplete search repeats only once the synced pauses arrive, which reruns this effect.
    const retry = searchRetryMs === undefined || searchRetryMaxMs === undefined
      ? undefined
      : { delay: Math.min(searchRetryMs, searchRetryMaxMs), max: searchRetryMaxMs }
    const schedule = (refresh: boolean, delay: number): void => {
      timer = window.setTimeout(() => {
        run(refresh).then((complete) => {
          if (complete || controller.signal.aborted || retry === undefined) return
          schedule(true, retry.delay)
          retry.delay = Math.min(retry.delay * 2, retry.max)
        }, () => {
          if (controller.signal.aborted) return
          setRemoteSearch(previous => ({
            ...previous, status: 'error', complete: true, hasMore: false,
          }))
        })
      }, delay)
    }
    schedule(false, expanded ? 0 : SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [collapsed, normalizedQuery, archivedSearch, searchedArchive, before, searchSessions,
    searchRetryMs, searchRetryMaxMs])
  const pickWorkspace = useCallback((workspaceId: WorkspaceId): void => {
    closeAddWorkspace()
    startSession(workspaceId, { clearPreviousDraft: false })
  }, [closeAddWorkspace, startSession])
  const closePicker = useCallback((): void => { closeAddWorkspace() }, [closeAddWorkspace])


  // The Workspace header's verb opens the Edit workspace dialog through the
  // injected request; the browser only renders whatever delete request is
  // pending, so the dialog outlives a row unmount during collapse.
  const workspaceActionRequest = useWorkspaceActionRequest(value => value)
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false)
  const handleOrderPick = useCallback((mode: SessionOrderBy): void => {
    actions.setOrderBy(mode, activeSessionOrders)
  }, [actions, activeSessionOrders])
  const closeWorkspaceMenu = useCallback((): void => { setWorkspaceMenuOpen(false) }, [])
  const handleWorkspaceMenuSelect = useCallback((id: string): void => {
    setWorkspaceMenuOpen(false)
    /* v8 ignore next -- Menu emits only the rename row supplied above. */
    if (id !== 'rename' || currentWorkspace === undefined) return
    editProject(currentWorkspace.workspaceId)
  }, [currentWorkspace, editProject])

  // The search results' restore button; the row actions own the rest of the
  // Session verbs as slot entries.
  const onSessionUnarchive = useCallback((sessionId: SessionNode['id']) => {
    unarchiveSession(sessionId).catch((reason: unknown) => {
      console.warn('session unarchive rejected:', reason)
    })
  }, [unarchiveSession])

  // The section names the Workspace it lists; a registry with no current
  // Workspace falls back to the area's own name.
  const workspaceTitle = currentWorkspace?.title ?? t('section.workspaces')
  const revealInCurrentWorkspace = revealSessionId !== undefined
    && currentWorkspace?.sessionIds.includes(revealSessionId) === true
  return (
    <div className={clsx(css.root, !wide && css.rail)}>
      <div className={clsx(css.sectionHeader, wide && searchSpacingMotionEnabled && css.searchSpacingMotion)} data-sidebar-workspace-header="">
        {wide && (
          <span
            className={clsx(css.sectionLabel, css.wide, searchExpanded && css.sectionLabelHidden)}
            {...currentWorkspace === undefined ? {} : { title: currentWorkspace.path }}
          >
            {workspaceTitle}
          </span>
        )}
        {wide && (
          <div className={clsx(css.searchSlot, searchExpanded && css.searchSlotExpanded)}>
            <div
              ref={searchRoot}
              className={clsx(css.search, searchExpanded && css.searchExpanded)}
              onClick={() => {
                closeAddWorkspace()
                changeSearchExpanded(true)
                focusSearch()
              }}
            >
              <Tooltip label={t('search')} shortcutKeys={searchShortcut?.keys} side="bottom" delayMs={500} disabled={searchExpanded}>
                <button
                  type="button"
                  className={css.searchButton}
                  aria-label={t('search.sessions.aria')}
                  aria-keyshortcuts={searchShortcut?.aria}
                  aria-expanded={searchExpanded}
                  onClick={() => {
                    requestSearch()
                  }}
                >
                  <IconSearchOutlineRegular size={searchExpanded ? 11 : 14} />
                </button>
              </Tooltip>
              <input
                ref={searchInput}
                className={css.searchInput}
                type="text"
                placeholder={t('search.placeholder')}
                maxLength={SEARCH_QUERY_MAX_CODE_UNITS}
                value={query}
                tabIndex={searchExpanded ? 0 : -1}
                onChange={(e) => { setQuery(sanitizeSearchQuery(e.target.value)) }}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return
                  setQuery('')
                  changeSearchExpanded(false)
                }}
              />
              {searchExpanded && (
                <button
                  type="button"
                  className={css.clearButton}
                  aria-label={t('search.clear')}
                  onClick={(e) => {
                    e.stopPropagation()
                    setQuery('')
                    changeSearchExpanded(false)
                  }}
                >
                  <IconCloseFillRegular />
                </button>
              )}
            </div>
          </div>
        )}
        <div className={clsx(css.headerActions, wide && searchExpanded && css.headerActionsHidden)}>
          {wide && (
            <ViewOptionsMenu
              orderBy={orderBy}
              archivedFilter={archivedFilter}
              onOrderPick={handleOrderPick}
              onArchivedFilterPick={actions.setArchivedFilter}
              t={t}
            />
          )}
          {/* The Workspace's own verbs: rename. Closing lives on the tab's
              context menu, which is where the Workspace list lives now. */}
          {wide && currentWorkspace !== undefined && (
            <Menu
              open={workspaceMenuOpen}
              onClose={closeWorkspaceMenu}
              items={[
                { id: 'rename', label: t('rename'), icon: <IconEditOutlineRegular /> },
              ]}
              onSelect={handleWorkspaceMenuSelect}
              align="end"
              dense
              portal
              anchor={(
                <Tooltip label={t('actions.workspace.aria', { name: workspaceTitle })} side="bottom" delayMs={500}>
                  <button
                    type="button"
                    className={css.iconButton}
                    aria-label={t('actions.workspace.aria', { name: workspaceTitle })}
                    onClick={() => { setWorkspaceMenuOpen(v => !v) }}
                  >
                    <IconEllipsisOutlineRegular />
                  </button>
                </Tooltip>
              )}
            />
          )}
        </div>
        {wide && headerActionCount > 0 && (
          <div
            className={clsx(css.headerActions, css.headerActionList, searchExpanded && css.headerActionsHidden)}
            style={{ '--workspace-header-action-count': headerActionCount } as CSSProperties}
          >
            {renderSlot('sidebar.workspaces.header.action', { busy: shortcutState.directoryBusy, addWorkspace })}
          </div>
        )}
        {/* Hidden add flow: header actions adopt their directory through it and its error dialog. */}
        <WorkspacePickFlow
          t={t}
          open={false}
          anchorRef={anchorRef}
          useWorkspaces={useWorkspaces}
          createWorkspace={createWorkspace}
          useDirectoryFlow={useDirectoryFlow}
          renderDirectoryFlow={renderNoDirectoryFlow}
          addOnly
          ref={pickFlow}
          onBusyChange={setDirectoryBusy}
          side="right"
          onPick={pickWorkspace}
          onClose={closePicker}
        />

      </div>

      {/* The collapsed rail keeps search as its own 36px control. */}
      {!wide && <div className={css.search}>
        <Tooltip label={t('search')} shortcutKeys={searchShortcut?.keys}>
          <button
            type="button"
            className={css.searchButton}
            aria-label={t('search.sessions.aria')}
            aria-keyshortcuts={searchShortcut?.aria}
            onClick={() => {
              requestSearch()
            }}
          >
            <IconSearchOutlineRegular size={18} />
          </button>
        </Tooltip>
      </div>}

      {/* Always-mounted seat keeps the region's flex slot while the list
          itself is wide-only. */}
      <div ref={wide ? bindScrollerRef : undefined} className={clsx(css.listArea, collapsed && css.collapsing)} data-sidebar-list-area="">
        {wide && (normalizedQuery !== ''
          ? (
            <SearchResults
              usePanelInfo={usePanelInfo}
              useSessionAccess={useSessionAccess}
              useSessions={useSessions}
              useSessionStatus={useSessionStatus}
              open={openSearchResult}
              onUnarchive={onSessionUnarchive}
              workspaces={storedWorkspaces}
              archivedSessionIds={archivedSessionIds}
              archivedFilter={archivedFilter}
              query={normalizedQuery}
              remote={remoteSearch}
              resultLimit={page.limit}
              showMore={showMore}
              renderSlot={renderSlot}
              home={home}
              t={t}
            />
          )
          : (
            // Watermarks are per-Workspace browsing state. Remounting on the
            // account keeps one Workspace's expanded list from leaking into the
            // next; `animationResetKey` alone preserves component state.
            <SessionList
              key={accountKey ?? ''}
              list={list}
              sessionIds={orderedSessionIds}
              rowState={rowState}
              onLeaveArchivedOnly={leaveArchivedOnly}
              useSessionStatus={useSessionStatus}
              current={mainSessionId}
              ready={list.phase === 'ready' && workspaceReady}
              animationResetKey={`${accountKey ?? ''}/${orderBy}/${archivedFilter}`}
              open={guardedOpen}
              onSessionRenameRequest={requestSessionRename}
              renderSlot={renderSlot}
              renderFactorySlot={renderFactorySlot}
              useContextMenuOpener={useContextMenuOpener}
              useContextMenu={useContextMenu}
              useSessionAccess={useSessionAccess}
              home={home}
              setSessionOrder={saveSessionOrder}
              revealSessionId={revealInCurrentWorkspace ? revealSessionId : undefined}
              onSessionRevealed={acknowledgeSessionReveal}
              t={t}
            />
          ))}
      </div>

      {workspaceActionRequest !== null && <WorkspaceDialogs
        key={`${workspaceActionRequest.action}/${workspaceActionRequest.workspaceId}`}
        request={workspaceActionRequest}
        workspaces={storedWorkspaces}
        deleteWorkspace={deleteWorkspace}
        settleWorkspaceAction={settleWorkspaceAction}
        t={t}
      />}
    </div>
  )
}
