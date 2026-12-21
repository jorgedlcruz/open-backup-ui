"use client"
// Open Backup UI v1.6.0

import * as React from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import { OpenBackupLogo } from "@/components/brand/open-backup-logo"
import { BookOpen, ChevronDown, Briefcase, Server, Shield, ShieldCheck, LayoutDashboard, PanelsTopLeft, Database, FileKey, Palette, Blocks, UserRoundCog, Building2, Bell, FileText, Star, ShieldAlert, Activity, Sparkles, Network, Aperture, Menu, X, Settings, ArrowLeft, ArrowDownCircle, Users, Plug } from "lucide-react"
import { Button } from "@/components/ui/button"
import styles from "./mobile-navigation.module.css"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { ChevronRight, RotateCcw } from "lucide-react"
import { azureJobSections, azureLenses, azureWorkspaces } from "@/lib/vbazure/navigation"
import { defaultSectionNames, useSectionNames } from "@/lib/context/section-names-context"
import { useI18n } from "@/components/providers/i18n-provider"
import { lenses } from "@/lib/lens/navigation"
import { navigationLabels } from "@/lib/navigation/breadcrumbs"
import type { Platform } from "@/lib/data-sources/model"
import { isSettingsPath, settingsReturnPath } from "@/lib/navigation/settings"
import { isProtectedDataPath } from "@/lib/protected-data/navigation"

// VBR Group with subpages
const vbrItems = [
  {
    title: navigationLabels["/vbr/topology"],
    href: "/vbr/topology",
    icon: Network,
  },
  {
    title: navigationLabels["/vbr/threat-center"],
    href: "/vbr/threat-center",
    icon: ShieldAlert,
  },
  { title: navigationLabels["/vbr/security-compliance"], href: "/vbr/security-compliance", icon: ShieldCheck },
  {
    title: navigationLabels["/vbr/jobs"],
    href: "/vbr/jobs",
    icon: Briefcase,
  },
  {
    title: navigationLabels["/vbr/protected-data"],
    href: "/vbr/protected-data",
    icon: Shield,
  },
  {
    title: "Inventory",
    href: "/vbr/inventory",
    icon: Database,
    items: [
      { title: navigationLabels["/vbr/inventory/active-directory"], href: "/vbr/inventory/active-directory" },
      {
        title: navigationLabels["/vbr/inventory/virtual"],
        href: "/vbr/inventory/virtual",
      },
      {
        title: navigationLabels["/vbr/inventory/protection-groups"],
        href: "/vbr/inventory/protection-groups",
      },
      {
        title: navigationLabels["/vbr/inventory/unstructured"],
        href: "/vbr/inventory/unstructured",
      },
      {
        title: navigationLabels["/vbr/inventory/entra"],
        href: "/vbr/inventory/entra",
      },
    ]
  },
  {
    title: "Backup Infrastructure",
    href: "/vbr/infrastructure", // This will likely redirect or we can handle it
    icon: Server,
    items: [
      {
        title: navigationLabels["/vbr/infrastructure/proxies"],
        href: "/vbr/infrastructure/proxies",
      },
      {
        title: navigationLabels["/vbr/infrastructure/repositories"],
        href: "/vbr/infrastructure/repositories",
      },
      {
        title: navigationLabels["/vbr/infrastructure/managed-servers"],
        href: "/vbr/infrastructure/managed-servers",
      },
    ]
  },
  { title: navigationLabels["/vbr/recovery-center"], href: "/vbr/recovery-center", icon: RotateCcw },
  { title: navigationLabels["/vbr/activity"], href: "/vbr/activity", icon: Activity },
]

// VBM Group - Veeam Backup for M365
const vbmItems = [
  {
    title: navigationLabels["/vbm/dashboard"],
    href: "/vbm/dashboard",
    icon: LayoutDashboard,
  },
  {
    title: navigationLabels["/vbm/jobs"],
    href: "/vbm/jobs",
    icon: Briefcase,
  },
  {
    title: navigationLabels["/vbm/protected-items"],
    href: "/vbm/protected-items",
    icon: Shield,
  },
  {
    title: navigationLabels["/vbm/organizations"],
    href: "/vbm/organizations",
    icon: Building2,
  },
  {
    title: "Backup Infrastructure",
    href: "/vbm/infrastructure",
    icon: Server,
    items: [
      {
        title: navigationLabels["/vbm/infrastructure/proxies"],
        href: "/vbm/infrastructure/proxies",
      },
      {
        title: navigationLabels["/vbm/infrastructure/repositories"],
        href: "/vbm/infrastructure/repositories",
      },
    ]
  },
  { title: navigationLabels["/vbm/recovery-center"], href: "/vbm/recovery-center", icon: RotateCcw },
]

// VRO Group - Veeam Recovery Orchestrator
const vroItems = [
  {
    title: navigationLabels["/vro"],
    href: "/vro",
    icon: ShieldCheck,
  },
]

// K10 Group - single page
const k10Items = [
  {
    title: navigationLabels["/k10"],
    href: "/k10",
    icon: ShieldCheck,
    badge: "Coming",
  },
]

// Analytics Group - Veeam ONE
const analyticsItems = [
  {
    title: navigationLabels["/analytics/threat-center"],
    href: "/analytics/threat-center",
    icon: ShieldAlert,
  },
  {
    title: navigationLabels["/analytics/alarms"],
    href: "/analytics/alarms",
    icon: Bell,
  },
  {
    title: navigationLabels["/analytics/dashboards"],
    href: "/analytics/dashboards",
    icon: LayoutDashboard,
  },
  {
    title: navigationLabels["/analytics/reports"],
    href: "/analytics/reports",
    icon: FileText,
  },
  {
    title: navigationLabels["/analytics/saved-reports"],
    href: "/analytics/saved-reports",
    icon: Star,
  },
]

const documentationItems = [
  {
    title: "Veeam Backup & Replication",
    href: "https://helpcenter.veeam.com/docs/backup/vsphere/overview.html",
  },
  {
    title: "Veeam Recovery Orchestrator",
    href: "https://helpcenter.veeam.com/docs/vro/userguide/overview.html",
  },
  {
    title: "Veeam Backup for M365",
    href: "https://helpcenter.veeam.com/docs/vbo365/guide/vbo_introduction.html",
  },
  {
    title: "Kasten K10",
    href: "https://docs.kasten.io/",
  },
]

const settingsItems = [
  { title: "General", href: "/settings", icon: Settings },
  { title: "Data Sources", href: "/settings/data-sources", icon: Blocks },
  { title: navigationLabels["/settings/cache"], href: "/settings/cache", icon: Database },
  { title: "Licensing", href: "/settings/licensing", icon: FileKey },
  { title: "Branding", href: "/settings/branding", icon: Palette },
  { title: "AI Integrations", href: "/settings/ai-settings", icon: Sparkles },
  { title: navigationLabels["/settings/mcp"], href: "/settings/mcp", icon: Plug },
  { title: "Telemetry", href: "/settings/telemetry", icon: Activity },
  { title: "Updates", href: "/settings/updates", icon: ArrowDownCircle },
]
const identityItems = [
  { title: "Users", href: "/settings/identity/users", icon: Users },
  { title: "Roles", href: "/settings/identity/roles", icon: UserRoundCog },
  { title: "Applications", href: "/settings/identity/applications", icon: Blocks },
]

function SettingsMenuGroup({ label, items, pathname }: { label: string; items: typeof settingsItems; pathname: string }) {
  const { t } = useI18n()
  return <SidebarGroup>
    <SidebarGroupLabel>{label}</SidebarGroupLabel>
    <SidebarGroupContent>
      <SidebarMenu>
        {items.map(item => <SidebarMenuItem key={item.href}>
          <SidebarMenuButton asChild isActive={pathname === item.href} tooltip={t(item.title)}>
            <Link href={item.href} aria-label={t(item.title)} aria-current={pathname === item.href ? "page" : undefined}>
              <item.icon /><span>{t(item.title)}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>)}
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
}

function WorkspaceGroup({ section, label, children }: { section: Platform | "pulse" | "documentation"; label: string; children: React.ReactNode }) {
  const { t } = useI18n()
  const { state, isMobile } = useSidebar()
  const iconRail = !isMobile && state === "collapsed"
  const contentId = `sidebar-workspace-${section}`
  const preferenceKey = `open-backup-ui.sidebar.collapsed.${section}`
  const [collapsed, setCollapsed] = React.useState(false)

  React.useEffect(() => {
    try { setCollapsed(localStorage.getItem(preferenceKey) === "true") } catch { /* Storage may be disabled. */ }
    function syncPreference(event: StorageEvent) {
      if (event.key === preferenceKey || event.key === null) setCollapsed(event.newValue === "true")
    }
    window.addEventListener("storage", syncPreference)
    return () => window.removeEventListener("storage", syncPreference)
  }, [preferenceKey])

  function toggleGroup() {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(preferenceKey, String(next)) } catch { /* Keep the in-memory choice. */ }
  }

  return <SidebarGroup role="group" aria-label={label}>
    {iconRail ? <SidebarGroupLabel aria-hidden="true" className="font-bold group-data-[collapsible=icon]:mt-0 group-data-[collapsible=icon]:opacity-100">&mdash;</SidebarGroupLabel> :
      <SidebarGroupLabel asChild className="h-11 w-full cursor-pointer justify-between gap-2 text-start hover:bg-sidebar-accent hover:text-sidebar-accent-foreground md:h-8">
        <button type="button" aria-expanded={!collapsed} aria-controls={contentId}
          aria-label={t(collapsed ? "Expand {section}" : "Collapse {section}", { section: label })} onClick={toggleGroup}>
          <span className="truncate">{label}</span>
          <ChevronDown aria-hidden="true" className={collapsed ? "-rotate-90 rtl:rotate-90" : undefined} />
        </button>
      </SidebarGroupLabel>}
    <SidebarGroupContent id={contentId} hidden={!iconRail && collapsed}>{children}</SidebarGroupContent>
  </SidebarGroup>
}

function WorkspaceMenu({ id, label, href, items, icon: Icon, prefetch }: {
  id: string
  label: string
  href: string
  icon: typeof Aperture
  items: readonly { id: string; title: string; href: string }[]
  prefetch?: false
}) {
  const { t } = useI18n()
  const { state, isMobile } = useSidebar()
  const pathname = usePathname().replace(/\/$/, '')
  // A section may include the parent collection. Keep detail routes in that
  // collection unless a more specific child matches, such as SLAs.
  const active = items.find(item => item.href === pathname) ??
    items.find(item => item.href === href && pathname.startsWith(href + '/'))
  const [open, setOpen] = React.useState(!!active)
  React.useEffect(() => { if (active) setOpen(true) }, [active, pathname])
  const expanded = open && (isMobile || state !== 'collapsed')

  return <SidebarMenuItem>
    <div className="relative flex items-center">
      <SidebarMenuButton asChild isActive={!!active || pathname === href} tooltip={label} className="pr-8 group-data-[collapsible=icon]:pr-2">
        <Link href={href} prefetch={false} aria-label={label} aria-current={active && !expanded ? (pathname===href?'page':'location') : undefined}
          onClick={() => setOpen(true)}><Icon className="h-4 w-4"/><span>{label}</span></Link>
      </SidebarMenuButton>
      <button type="button" className="absolute right-1 rounded p-1 text-sidebar-foreground hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden"
        aria-label={t(open ? 'Collapse {section}' : 'Expand {section}', { section: label })}
        aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(value => !value)}>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`}/>
      </button>
    </div>
    {expanded && <SidebarMenuSub id={id}>
      {items.map(item => <SidebarMenuSubItem key={item.id}>
        <SidebarMenuSubButton asChild isActive={active === item}>
          <Link href={item.href} prefetch={prefetch} aria-current={active === item ? (pathname === item.href ? 'page' : 'location') : undefined}>{t(item.title)}</Link>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>)}
    </SidebarMenuSub>}
  </SidebarMenuItem>
}

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  configuredPlatforms: readonly Platform[]
}

export function AppSidebar({
  configuredPlatforms,
  ...props
}: AppSidebarProps) {
  const pathname = usePathname()
  const { t } = useI18n()
  const { toggleSidebar, isMobile, openMobile, setOpenMobile, state } = useSidebar()
  const mobileTrigger = React.useRef<HTMLButtonElement>(null)
  const mobileNavigationId = React.useId()
  const { sectionNames } = useSectionNames()
  const sectionLabel = (key: keyof typeof sectionNames) => sectionNames[key] === defaultSectionNames[key] ? t(sectionNames[key]) : sectionNames[key]
  // State for collapsible sub-menus in VBR
  const inventoryActive = pathname === '/vbr/inventory' || pathname.startsWith('/vbr/inventory/')
  const [inventoryOpen, setInventoryOpen] = React.useState(inventoryActive)
  React.useEffect(() => { if (inventoryActive) setInventoryOpen(true) }, [inventoryActive, pathname])
  const [infrastructureOpen, setInfrastructureOpen] = React.useState(false)
  const jobsActive = pathname === '/vbr/jobs' || pathname.startsWith('/vbr/jobs/') || pathname.startsWith('/vbr/sessions/')
  const [jobsOpen, setJobsOpen] = React.useState(jobsActive)
  React.useEffect(() => { if (jobsActive) setJobsOpen(true) }, [jobsActive, pathname])
  React.useEffect(() => { setOpenMobile(false) }, [pathname, setOpenMobile])

  function closeMobileMenu(event: React.KeyboardEvent) {
    if (isMobile && openMobile && event.key === "Escape") {
      event.preventDefault()
      setOpenMobile(false)
      mobileTrigger.current?.focus()
    }
  }

  const inSettings = isSettingsPath(pathname)
  const overviewActive = pathname === "/overview" || pathname === "/overview/workloads" || pathname === "/overview/history"
  const kioskActive = pathname === "/overview/kiosk-builder"
  const kioskAvailable = configuredPlatforms.some(platform => ['vbr', 'vb365', 'vbazure'].includes(platform))
  const [exitHref, setExitHref] = React.useState("/dashboard")
  const lastWorkspace = React.useRef<string | null>(null)
  React.useEffect(() => {
    const storageKey = "open-backup-ui.settings-return"
    if (inSettings) {
      let previous = lastWorkspace.current
      try { previous ??= sessionStorage.getItem(storageKey) } catch { /* Storage can be disabled. */ }
      setExitHref(settingsReturnPath(previous))
      return
    }
    function rememberWorkspace() {
      const { pathname, search, hash } = window.location
      const href = settingsReturnPath(pathname + search + hash)
      lastWorkspace.current = href
      try { sessionStorage.setItem(storageKey, href) } catch { /* The in-memory path still works. */ }
    }
    // Capture the current query and fragment when entering from any in-app link.
    function rememberBeforeNavigation(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null
      if (link instanceof HTMLAnchorElement && link.origin === location.origin && isSettingsPath(link.pathname)) rememberWorkspace()
    }
    rememberWorkspace()
    document.addEventListener("click", rememberBeforeNavigation, true)
    return () => document.removeEventListener("click", rememberBeforeNavigation, true)
  }, [inSettings, pathname])

  return (
    <>
    <div className={styles.header} onKeyDown={closeMobileMenu}>
      <Button ref={mobileTrigger} variant="ghost" className={styles.trigger}
        aria-label={t(openMobile ? "Close main menu" : "Open main menu")}
        aria-expanded={openMobile} aria-controls={mobileNavigationId}
        onClick={() => setOpenMobile(!openMobile)}>
        {openMobile ? <X size={20} /> : <Menu size={20} />}<span>{t("Menu")}</span>
      </Button>
      <div className={styles.brand}><OpenBackupLogo /></div>
    </div>
    {isMobile && !openMobile && !inSettings && (
      <Link className={styles.mobileSettings} href="/settings" aria-label={t("Settings")} title={t("Settings")}><Settings size={20} /></Link>
    )}
    <Sidebar collapsible="icon" {...props} id={mobileNavigationId} className={[styles.navigation, props.className].filter(Boolean).join(" ")}
      role={isMobile ? "navigation" : undefined} aria-label={isMobile ? t("Main navigation") : undefined}
      onKeyDown={closeMobileMenu}
      onClick={event => {
        if (isMobile && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && (event.target as HTMLElement).closest('a[href]')) setOpenMobile(false)
      }}>
      <SidebarHeader className="hidden md:flex">
        <SidebarMenu>
          <SidebarMenuItem className="flex items-center gap-2">
            <button
              type="button"
              className={styles.brandButton}
              data-compact={state === "collapsed"}
              aria-label={`Open Backup UI · ${t("Toggle Sidebar")}`}
              aria-expanded={state === "expanded"}
              title="Open Backup UI"
              onClick={toggleSidebar}
            >
              <OpenBackupLogo compact={state === "collapsed"} />
            </button>
            <SidebarTrigger className="group-data-[collapsible=icon]:hidden text-sidebar-foreground" />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      {inSettings && <SidebarHeader className="shrink-0 border-b border-sidebar-border">
        <SidebarMenu><SidebarMenuItem>
          <SidebarMenuButton asChild tooltip={t("Exit settings")}>
            <Link href={exitHref} prefetch={false} aria-label={t("Exit settings")}><ArrowLeft /><span>{t("Exit settings")}</span></Link>
          </SidebarMenuButton>
        </SidebarMenuItem></SidebarMenu>
      </SidebarHeader>}
      <SidebarContent>
        {inSettings ? <>
          <SettingsMenuGroup label={sectionNames.administration === defaultSectionNames.administration ? t("Settings") : sectionNames.administration} items={settingsItems} pathname={pathname} />
          {configuredPlatforms.includes("vbr") && <SettingsMenuGroup label={t("Identity")} items={identityItems} pathname={pathname} />}
        </> : <>
        <WorkspaceGroup section="pulse" label={t("Protection Pulse")}>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={overviewActive} tooltip={t("Overview")}>
                <Link href="/overview" prefetch={false} aria-current={overviewActive ? pathname === "/overview" ? "page" : "location" : undefined}><Activity /><span>{t("Overview")}</span></Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {kioskAvailable && <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={kioskActive} tooltip={t("Kiosk Builder")}>
                <Link href="/overview/kiosk-builder" prefetch={false} aria-current={kioskActive ? "page" : undefined}><PanelsTopLeft /><span>{t("Kiosk Builder")}</span></Link>
              </SidebarMenuButton>
            </SidebarMenuItem>}
          </SidebarMenu>
        </WorkspaceGroup>
        {configuredPlatforms.length === 0 && <SidebarGroup>
          <SidebarMenu><SidebarMenuItem>
            <SidebarMenuButton asChild tooltip={t("Data Sources")}>
              <Link href="/settings/data-sources" aria-label={t("Data Sources")}><Blocks /><span>{t("Data Sources")}</span></Link>
            </SidebarMenuButton>
          </SidebarMenuItem></SidebarMenu>
        </SidebarGroup>}
        {/* Veeam Backup & Replication Group */}
        {configuredPlatforms.includes("vbr") && <WorkspaceGroup section="vbr" label={sectionLabel('vbr')}>
          <SidebarMenu>
            <WorkspaceMenu id="sidebar-protection-lens" icon={Aperture} label={t("Protection Lens")} href="/vbr/lens" items={lenses} />
            {vbrItems.map((item) => {
              if (item.href === '/vbr/jobs') {
                return <SidebarMenuItem key={item.title}>
                  <div className="relative flex items-center">
                    <SidebarMenuButton asChild isActive={jobsActive} tooltip={t(item.title)} className="pr-8 group-data-[collapsible=icon]:pr-2">
                      <Link href={item.href} aria-current={jobsActive ? pathname === item.href ? 'page' : 'location' : undefined}><Briefcase className="h-4 w-4"/><span>{t(item.title)}</span></Link>
                    </SidebarMenuButton>
                    <button type="button" className="absolute right-1 rounded p-1 text-sidebar-foreground hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden" aria-label={t(jobsOpen ? 'Collapse {section}' : 'Expand {section}', { section: t('Jobs & Policies') })} aria-expanded={jobsOpen} aria-controls="sidebar-jobs-policies" onClick={() => setJobsOpen(!jobsOpen)}><ChevronDown className={`h-4 w-4 transition-transform ${jobsOpen ? '' : '-rotate-90'}`}/></button>
                  </div>
                  {jobsOpen && <SidebarMenuSub id="sidebar-jobs-policies">
                    {['/vbr/jobs/cloud-policies','/vbr/jobs/profiles'].map(href => {
                      const active = pathname === href || pathname.startsWith(href + '/')
                      return <SidebarMenuSubItem key={href}><SidebarMenuSubButton asChild isActive={active}>
                        <Link href={href} aria-current={active ? pathname === href ? 'page' : 'location' : undefined}>{t(navigationLabels[href])}</Link>
                      </SidebarMenuSubButton></SidebarMenuSubItem>
                    })}
                  </SidebarMenuSub>}
                </SidebarMenuItem>
              }
              // Determine if this item is a sub-menu (like Inventory)
              const isSubMenu = !!item.items
              // Determine state for this item
              const isOpen = item.title === "Inventory" ? inventoryOpen : item.title === "Backup Infrastructure" ? infrastructureOpen : false
              const setOpen = item.title === "Inventory" ? setInventoryOpen : item.title === "Backup Infrastructure" ? setInfrastructureOpen : () => { }

              if (isSubMenu && item.items) {
                return (
                  <SidebarMenuItem key={item.title}>
                    {item.href === '/vbr/inventory' ? <div className="relative flex items-center">
                      <SidebarMenuButton asChild isActive={inventoryActive} tooltip={t(item.title)} className="pr-8 group-data-[collapsible=icon]:pr-2">
                        <Link href={item.href} aria-current={inventoryActive ? pathname === item.href ? 'page' : 'location' : undefined}>
                          <Database /><span>{t(item.title)}</span>
                        </Link>
                      </SidebarMenuButton>
                      <button type="button" className="absolute right-1 rounded p-1 hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden" aria-label={t(isOpen ? 'Collapse {section}' : 'Expand {section}', {section:t(item.title)})} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
                        <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                    </div> : <SidebarMenuButton
                      onClick={() => setOpen(!isOpen)}
                      tooltip={t(item.title)}
                      isActive={item.items.some(sub => pathname === sub.href)}
                    >
                      {item.icon && <item.icon className="h-4 w-4" />}
                      <span>{t(item.title)}</span>
                      <ChevronDown className={`ml-auto h-4 w-4 transition-transform ${isOpen ? "rotate-0" : "-rotate-90"}`} />
                    </SidebarMenuButton>}
                    {isOpen && (
                      <SidebarMenuSub>
                        {item.items.map((subItem) => (
                          <SidebarMenuSubItem key={subItem.href}>
                            <SidebarMenuSubButton asChild isActive={pathname === subItem.href || pathname.startsWith(subItem.href + '/')}>
                              <Link href={subItem.href}>
                                <span>{t(subItem.title)}</span>
                              </Link>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    )}
                  </SidebarMenuItem>
                )
              }

              // Standard Item
              const isActive = item.href === '/vbr/protected-data' ? isProtectedDataPath(pathname)
                : item.href === '/vbr/activity' || item.href === '/vbr/recovery-center' || item.href === '/vbr/security-compliance' ? pathname === item.href || pathname.startsWith(item.href + '/')
                : item.href === '/vbr/jobs' ? pathname === item.href || pathname.startsWith('/vbr/jobs/') || pathname.startsWith('/vbr/sessions/') : pathname === item.href
              return (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={isActive} tooltip={t(item.title)}>
                    <Link href={item.href!} aria-current={isActive ? pathname === item.href ? 'page' : 'location' : undefined}>
                      {item.icon && <item.icon className="h-4 w-4" />}
                      <span>{t(item.title)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )
            })}
          </SidebarMenu>
        </WorkspaceGroup>}

        {/* Veeam Backup for M365 Group */}
        {configuredPlatforms.includes("vb365") && <WorkspaceGroup section="vb365" label={sectionLabel('vbm')}>
          <SidebarMenu>
            {vbmItems.map((item) => {
              // Collapsible Item with children
              if (item.items && item.items.length > 0) {
                const isItemActive = pathname.startsWith(item.href || "")
                return (
                  <SidebarMenuItem key={item.title}>
                    <Collapsible defaultOpen={isItemActive} className="group/collapsible">
                      <CollapsibleTrigger asChild>
                        <SidebarMenuButton tooltip={t(item.title)}>
                          {item.icon && <item.icon className="h-4 w-4" />}
                          <span>{t(item.title)}</span>
                          <ChevronRight className="ml-auto h-4 w-4 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                        </SidebarMenuButton>
                      </CollapsibleTrigger>
                      {item.items && (
                        <CollapsibleContent>
                          <SidebarMenuSub>
                            {item.items.map((subItem) => (
                              <SidebarMenuSubItem key={subItem.title}>
                                <SidebarMenuSubButton asChild isActive={pathname === subItem.href}>
                                  <Link href={subItem.href}>{t(subItem.title)}</Link>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            ))}
                          </SidebarMenuSub>
                        </CollapsibleContent>
                      )}
                    </Collapsible>
                  </SidebarMenuItem>
                )
              }

              // Standard Item
              return (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={pathname === item.href} tooltip={t(item.title)}>
                    <Link href={item.href}>
                      {item.icon && <item.icon className="h-4 w-4" />}
                      <span>{t(item.title)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )
            })}
          </SidebarMenu>
        </WorkspaceGroup>}

        {configuredPlatforms.includes("vbazure") && <WorkspaceGroup section="vbazure" label={sectionLabel('vbazure')}>
          <SidebarMenu>
            <WorkspaceMenu id="sidebar-azure-lens" icon={Aperture} label={t("Azure Lens")} href="/vbazure" items={azureLenses} prefetch={false} />
            {azureWorkspaces.map(({id, href, title, icon: Icon}) => {
              if (id === 'jobs') return <WorkspaceMenu key={href} id="sidebar-azure-jobs" icon={Icon} label={t(title)} href={href} items={azureJobSections} prefetch={false} />
              const active = pathname === href || pathname.startsWith(href + '/') || (id === 'recovery' && pathname === '/vbazure/restore')
              return <SidebarMenuItem key={href}>
                <SidebarMenuButton asChild isActive={active} tooltip={t(title)}>
                  <Link href={href} prefetch={false} aria-current={active ? (pathname === href ? "page" : "location") : undefined}>
                    <Icon /><span>{t(title)}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            })}
          </SidebarMenu>
        </WorkspaceGroup>}

        {configuredPlatforms.includes("vro") && <WorkspaceGroup section="vro" label={sectionLabel('vro')}>
          <SidebarMenu>
            {vroItems.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton asChild isActive={pathname === item.href} tooltip={t(item.title)}>
                  <Link href={item.href}>
                    {item.icon && <item.icon className="h-4 w-4" />}
                    <span>{t(item.title)}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </WorkspaceGroup>}

        {/* Analytics Group */}
        {configuredPlatforms.includes("one") && <WorkspaceGroup section="one" label={sectionLabel('analytics')}>
          <SidebarMenu>
            {analyticsItems.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton asChild isActive={pathname === item.href} tooltip={t(item.title)}>
                  <Link href={item.href}>
                    {item.icon && <item.icon className="h-4 w-4" />}
                    <span>{t(item.title)}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </WorkspaceGroup>}

        {/* Kasten K10 Group */}
        {configuredPlatforms.includes("kasten") && <WorkspaceGroup section="kasten" label={sectionLabel('k10')}>
          <SidebarMenu>
            {k10Items.map((item) => (
              <SidebarMenuItem key={item.title} className="flex min-w-0 items-center gap-1 pr-1">
                <SidebarMenuButton asChild isActive={pathname === item.href} tooltip={t(item.title)} className="min-w-0 flex-1">
                  <Link href={item.href}>
                    {item.icon && <item.icon className="h-4 w-4" />}
                    <span className="truncate">{t(item.title)}</span>
                  </Link>
                </SidebarMenuButton>
                {item.badge && (
                  <SidebarMenuBadge className="static shrink-0 whitespace-nowrap opacity-50">
                    {t(item.badge)}
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </WorkspaceGroup>}

        {/* Documentation Group */}
        <WorkspaceGroup section="documentation" label={sectionLabel('documentation')}>
          <SidebarMenu>
            {documentationItems.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton asChild>
                  <a href={item.href} target="_blank" rel="noopener noreferrer">
                    <BookOpen className="h-4 w-4" />
                    <span>{t(item.title)}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </WorkspaceGroup>
        </>}
      </SidebarContent>
      <SidebarFooter className="shrink-0 border-t border-border">
        {!inSettings && (!isMobile || openMobile) && <SidebarMenu><SidebarMenuItem>
          <SidebarMenuButton asChild tooltip={t("Settings")}>
            <Link href="/settings" aria-label={t("Settings")}><Settings /><span>{t("Settings")}</span></Link>
          </SidebarMenuButton>
        </SidebarMenuItem></SidebarMenu>}
        <div className="flex justify-center text-sm text-muted-foreground">
          <span className="group-data-[collapsible=icon]:hidden">{t("Crafted with")} </span>
          <span className="text-red-500">❤️</span>
          <span className="group-data-[collapsible=icon]:hidden"> {t("for the Community")}</span>
        </div>
      </SidebarFooter>
    </Sidebar>
    </>
  )
}
