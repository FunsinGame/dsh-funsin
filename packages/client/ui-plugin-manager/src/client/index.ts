/**
 * Plugin manager, browser half: the **Plugins** entry of the activity bar and
 * the management page it opens in the frame's activity area. The page installs,
 * enables, disables, and removes the bundles of the Host's profile through the
 * `pluginManager` Remote and switches their rows in the profile's user layer.
 * A plugin that carries its own configuration renders it on this page through
 * the slots the page declares (`slot-contract.ts`).
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: the ctx.modules Context merge.
import type {} from '@deepseek-ai/dsh-client-modules/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the root `shell.activity` keyed slot the page registers into and
// the `shell.activitybar.items` glyph list the entry registers into, both
// declared by ui-layout.
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remoteAccess Context merge.
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
// Type-only: the ctx.remote Context merge and the forwarded-event key face.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { installPluginReference } from './plugin-reference.ts'
// Type-only: the forwarded events' own declaration (`$on`'s key face resolves
// through the owning package's client-safe types subpath).
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import { BundleFeaturePreview, PluginDetailShell } from './PluginDetailShell.tsx'
import { PluginEnableButton, PluginManagerPage } from './PluginManagerPage.tsx'
import { PluginRefreshToast, type PluginRefreshToastFace } from './PluginRefreshToast.tsx'
import { PluginsPanelIcon } from './PluginsPanelIcon.tsx'
import { configLedgerSource } from './config-ledger.ts'
import { tabLedgerSource } from './tab-ledger.ts'
import { createSectionLedger, type PluginSectionRegistry } from './section-ledger.ts'
import { PluginManagerController } from './manager-store.ts'
import { en, ja, es, fr, de, ru, pt, zh, type PluginManagerLocaleKey } from './locales.ts'
import { createNavigationStore, MINE_SIDEBAR_WIDTH_STORAGE_KEY } from './navigation-store.ts'
import { followCompletedUpgrades, followRemovedPackages } from './removed-package-selection.ts'
import type {} from './slot-contract.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Read-only management activity, independent of the visible Plugins page. */
    pluginChanges: {
      /**
       * Observe whether a bundle or one of its rows is being changed.
       * @param packageName Bundle package name.
       * @returns A snapshot source whose subscriptions belong to the caller.
       */
      bundle(packageName: string): HostObservable<boolean>
    }

    /** Cross-plugin navigation to the Plugins activity. */
    pluginNavigation: {
      /**
       * Open a bundle's details without changing the current Session.
       * An absent bundle displays the plugin list after loading.
       * @param packageName - npm package name of the bundle.
       */
      openBundle(packageName: string): void
      /** Open a registered built-in settings page.
       * @param id Registration id of the settings item.
       */
      openItem(id: string): void
      /** Open the Plugins main list without opening a dialog or changing the current Session. */
      openList(): void
      /**
       * Open an entry contributed to the Installed sidebar.
       * @param sectionId - registered section id.
       * @param entryId - entry id within that section.
       */
      openSection(sectionId: string, entryId: string): void
    }

    /** Registry for workspace sections shown in the Installed Plugins sidebar before Experimental plugins. */
    pluginSections: PluginSectionRegistry
  }
}

export type { PluginManagerPageProps } from './PluginManagerPage.tsx'
export type { ConfigLedger, OfficialItem, SettingsSectionItem } from './config-ledger.ts'
export type { PluginManagerFace } from './manager-store.ts'
export type { PluginManagerLocaleKey } from './locales.ts'
export type { ContributedSection, PluginSectionRegistry, PluginSectionsFace } from './section-ledger.ts'
export type {
  ConfigPageForm, PluginActivationOwnerProps, PluginAddActionsProps, PluginTabInstall, PluginTabProps, PluginTabUpdate,
  PluginConfigViewProps, PluginDetailProps, PluginDetailShellAction, PluginDetailShellFact, PluginDetailShellProps,
  PluginPackageRef, PluginRowRef, PluginsSubject,
  PluginSectionAction, PluginSectionDetailProps, PluginSectionEntry, PluginSectionRegistration,
  PluginSectionSnapshot, PluginSectionToggle,
} from './slot-contract.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Plugin manager tab copy. */
    'pluginManager': PluginManagerLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'pluginManager'

/** The id shared by the activity-bar entry and the content view it opens. */
export const PANEL_ID = 'plugins' as MainPanelId

/** Services required by the activity-bar registration, responsive queries, Remote methods, and access. */
export const inject = [
  'slots', 'locale', 'theme', 'remote', 'remote:pluginManager', 'remote:pluginInventory',
  'remote:pluginRegistryProbe', 'configForms', 'layout', 'remoteAccess', 'modules', 'uiResponsive',
]

/**
 * Contribute the Plugins entry to the activity bar with the management activity
 * it opens, and keep it current on the Host's change events, while the current
 * Peer may list the installed bundles.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-plugin-manager: dictionaries')
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'plugins.detail.shell', scope: 'root', locale: NS,
  }, PluginDetailShell), 'ui-plugin-manager: detail shell factory')
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'plugins.detail.toggle', scope: 'root', locale: NS,
  }, PluginEnableButton), 'ui-plugin-manager: detail enable button')
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'plugins.detail.preview', scope: 'root', locale: NS,
  }, BundleFeaturePreview), 'ui-plugin-manager: detail preview')
  const t = ctx.locale.bind(NS)
  installPluginReference(ctx, t)
  const controller = new PluginManagerController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'ui-plugin-manager: controller')
  ctx.provide('pluginChanges', { bundle: packageName => controller.observeChanges(packageName) })
  const sectionLedger = createSectionLedger()
  ctx.provide('pluginSections', sectionLedger.registry)
  // The page is a top-level activity: it belongs to the profile, not to a
  // Session, and the activity-bar entry selects it in place of the Workspace
  // columns. What is installed and switched on is the page's own; a plugin's
  // configuration arrives through the slots the page declares here, so the
  // page never names a configurable plugin.
  const configLedger = configLedgerSource(ctx)
  const face = controller.inject(configLedger, tabLedgerSource(ctx), text => ctx.locale.resolveText(text))
  ctx.remoteAccess.whenAccess('pluginManager/listBundles', function* () {
    // The Host says when what is installed, enabled, or composed changed — from
    // this page, the CLI, or another browser — and streams install output.
    // A page never rendered holds no snapshot to refresh.
    const refresh = (): void => {
      // A profile change can replace a bundle's files, and a restarted Host is read afresh.
      controller.details.reset()
      if (controller.getSnapshot().status !== 'idle') void controller.load()
    }
    // Host changes made while access was withdrawn reached no subscription below.
    refresh()
    yield ctx.remote.$on('plugin-manager/changed', refresh)
    yield ctx.remote.$on('plugin-manager/install-log', (chunk) => { controller.appendLog(chunk) })
    yield ctx.remote.$on('plugin-manager/install-state', (progress) => { controller.installProgress(progress) })
    yield ctx.remote.$on('plugin-manager/update-state', (progress) => { controller.updateProgress(progress) })
    yield ctx.on('connection/reset', refresh)
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'plugin-manager.refresh-toast', locale: NS,
      inject: (): PluginRefreshToastFace => ({
        hooks: { pluginManager: face.hooks.pluginManager },
        dismissNotice: face.dismissNotice,
      }),
    }, PluginRefreshToast))
    yield ctx.slots.inject('shell.activity', function* () {
      const sidebarWidthMemory = createSnapshotStore<number | null>(null, { persist: { name: MINE_SIDEBAR_WIDTH_STORAGE_KEY } })
      const savedWidth = sidebarWidthMemory.getSnapshot()
      const handle = createNavigationStore(typeof savedWidth === 'number' && Number.isFinite(savedWidth) ? savedWidth : null)
      const instance = handle.create()
      const store: typeof handle = { ...handle, create: () => instance }
      let lastWidth = instance.getSnapshot().sidebarWidth
      yield instance.subscribe(() => {
        const width = instance.getSnapshot().sidebarWidth
        if (width === lastWidth) return
        lastWidth = width
        sidebarWidthMemory.set(width)
      })
      yield followRemovedPackages(face.hooks.pluginManager, instance.actions.forgetRemovedPackages)
      yield followCompletedUpgrades(face.hooks.pluginManager, instance.actions.openUpgradedPackage)
      yield ctx.slots.register({
        name: 'shell.activity',
        key: PANEL_ID,
        locale: NS,
        store,
        inject: () => ({
          ...face,
          hooks: { ...face.hooks, sections: sectionLedger.source, clientSync: ctx.modules.entries.state },
          retryClient: () => { void ctx.modules.entries.retry().catch((error: unknown) => { ctx.logger.error(error) }) },
        }),
        children: {
          'plugins.add.actions': { kind: 'list', scope: 'root' },
          'plugins.tab': { kind: 'list', scope: 'root' },
          'plugins.section.detail': { kind: 'keyed', scope: 'root' },
          'plugins.item': { kind: 'list', scope: 'root' },
          'plugins.item.preview': { kind: 'keyed', scope: 'root' },
          'plugins.item.control': { kind: 'keyed', scope: 'root' },
          'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
          'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
          'plugins.bundle.settings': { kind: 'list', scope: 'root' },
          'plugins.row.config': { kind: 'keyed', scope: 'root' },
          'plugins.detail.actions': { kind: 'list', scope: 'root' },
          'plugins.detail.badge': { kind: 'list', scope: 'root' },
          'plugins.detail.section': { kind: 'list', scope: 'root' },
        },
      }, PluginManagerPage)
      yield ctx.layout.activityInfo.subscribe(() => {
        if (ctx.layout.activityInfo.getSnapshot().activeId !== PANEL_ID && instance.getSnapshot().view.kind === 'tabPage') {
          instance.actions.setView({ kind: 'list' })
        }
      })
      const openList = (): void => {
        ctx.layout.selectActivity(PANEL_ID)
        instance.actions.setTab('installed')
        instance.actions.setView({ kind: 'list' })
      }
      const disposeNavigation = ctx.reflect.provide('pluginNavigation', {
        openList,
        openItem: (id: string) => {
          openList()
          instance.actions.setView({ kind: 'item', id })
        },
        openSection: (sectionId: string, entryId: string) => {
          ctx.layout.selectActivity(PANEL_ID)
          instance.actions.setTab('installed')
          instance.actions.setView({ kind: 'section', sectionId, entryId })
        },
        openBundle: (packageName: string) => {
          ctx.layout.selectActivity(PANEL_ID)
          instance.actions.setDetailTab(packageName, 'settings')
          instance.actions.setTab('installed')
          instance.actions.setView({ kind: 'package', name: packageName })
        },
      })
      yield () => { void disposeNavigation() }
    })
    // The rail entry addresses that view by the same id; the activity bar owns
    // the button, tooltip, and selected marker around this glyph.
    yield ctx.slots.inject('shell.activitybar.items', () => ctx.slots.register({
      name: 'shell.activitybar.items',
      id: PANEL_ID,
      order: 0,
      label: () => t('panel'),
      locale: NS,
    }, PluginsPanelIcon))
  })
}
