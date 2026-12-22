"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"

import { Trans } from '@/components/providers/i18n-provider'

import { ArrowRight, Database, LayoutDashboard, ListChecks, ShieldCheck } from "lucide-react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useThemeConfig } from "@/components/active-theme"
import { useSidebar } from "@/components/ui/sidebar"
import { useSectionNames } from "@/lib/context/section-names-context"
import { Panel } from "@/components/investigation/shared"
import { THEMES } from "@/lib/themes"
import { cn } from "@/lib/utils"
import styles from "./branding.module.css"

export function ThemePreview() {
    const { t } = useI18n()
    const { theme } = useThemeConfig()
    const { open } = useSidebar()
    const { sectionNames } = useSectionNames()
    const name = THEMES.find(preset => preset.value === theme.preset)?.name || "Default"
    return <Panel title="Live preview" subtitle={t(name) + " · " + t("Applies instantly")} action={<span className={styles.sampleTag}>{t("EXAMPLE DATA")}</span>}>
        <div className={styles.previewBody}>
            <div className={styles.previewShell} aria-label={t("Sample operations console")}>
                <div className={cn(styles.previewNav, !open && styles.previewNavCollapsed)} aria-label={t("Sample navigation")}>
                    <div className={styles.previewBrand}><ShieldCheck size={18} />{open && "Backup UI"}</div>
                    {open && <div className={styles.navLabel}>{sectionNames.vbr}</div>}
                    <div className={cn(styles.navItem, styles.navActive)}><LayoutDashboard size={14} />{open && t("Overview")}</div>
                    <div className={styles.navItem}><ListChecks size={14} />{open && t("Jobs")}</div>
                    <div className={styles.navItem}><Database size={14} />{open && t("Storage")}</div>
                </div>
                <div className={cn(styles.previewContent, theme.contentLayout === "centered" && styles.previewCentered)}>
                    <div className={styles.previewTitle}><div><h3>{t("Protection overview")}</h3><p>{t("A clear picture of today's operations")}</p></div><ShieldCheck size={20} className="text-primary" /></div>
                    <div className={styles.previewMetrics}>
                        <div className={styles.previewMetric}><span>{t("Protected workloads")}</span><strong>138</strong><small>{t("Across 12 jobs")}</small></div>
                        <div className={styles.previewMetric}><span>{t("Successful sessions")}</span><strong>98.4<small>%</small></strong><small><Trans>{"Last 24 hours"}</Trans></small></div>
                    </div>
                    <div className={styles.capacity}><div><span>{t("Repository capacity")}</span><strong>72%</strong></div><div className={styles.capacityBar}><span /></div><p>{t("7.2 TB used of 10 TB")}</p></div>
                    <div className={styles.previewTable}>
                        <table aria-label={t("Sample job results")}><thead><tr><th scope="col">{t("Protection job")}</th><th scope="col">{t("Last result")}</th></tr></thead><tbody>
                            <tr><td>{t("Daily virtual machines")}</td><td><Badge variant="success"><Trans>{"Success"}</Trans></Badge></td></tr>
                            <tr><td>{t("Off-site copy")}</td><td><Badge variant="warning"><Trans>{"Warning"}</Trans></Badge></td></tr>
                            <tr><td>{t("Database backup")}</td><td><Badge variant="destructive"><Trans>{"Failed"}</Trans></Badge></td></tr>
                        </tbody></table>
                    </div>
                    <div className={styles.previewActions}><Button asChild size="sm"><Link href="/vbr/lens/overview">{t("Open Overview")} <ArrowRight size={13} /></Link></Button><Button asChild size="sm" variant="outline"><Link href="/vbr/lens/operations"><Trans>{"Job Operations"}</Trans></Link></Button></div>
                </div>
            </div>
            <div className={styles.palette} aria-label={t("Current palette")}>
                {[['Background', '--background'], ['Surface', '--card'], ['Brand', '--primary'], ['Chart', '--chart-2']].map(([label, token]) => <div key={label}><span style={{ background: `var(${token})` }} /><p>{t(label)}</p></div>)}
            </div>
            <p className={styles.previewNote}>{t("Illustrative data only. Theme, color, font, density, and corner changes also apply to the application around this preview.")}</p>
        </div>
    </Panel>
}
