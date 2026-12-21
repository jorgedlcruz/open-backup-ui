"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"

import { useEffect, useState, type ReactNode } from "react"
import { useTheme } from "next-themes"
import { Check, Monitor, Palette, SlidersHorizontal, Type } from "lucide-react"
import { useThemeConfig } from "@/components/active-theme"
import { Panel } from "@/components/investigation/shared"
import { THEMES, THEME_FONTS, type ThemeType } from "@/lib/themes"
import { cn } from "@/lib/utils"
import { PresetSelector, ColorModeSelector, ThemeScaleSelector, ThemeRadiusSelector, ContentLayoutSelector, SidebarModeSelector, SectionNamesEditor, ResetThemeButton } from "./index"
import { BrandColors } from "./brand-colors"
import { ThemePreview } from "./theme-preview"
import ops from "@/components/operations/operations.module.css"
import styles from "./branding.module.css"

function Field({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return <div className={styles.field}><h3>{title}</h3>{hint && <p>{hint}</p>}{children}</div>
}

export function BrandingConsole() {
    const { t } = useI18n()
    const { theme, setTheme } = useThemeConfig()
    const { theme: mode, resolvedTheme } = useTheme()
    const [mounted, setMounted] = useState(false)
    useEffect(() => setMounted(true), [])
    const preset = THEMES.find(preset => preset.value === theme.preset)!
    const font = THEME_FONTS.find(font => font.value === theme.font)!
    return <div className={cn(ops.console, styles.page)}>
        <header className={ops.header}>
            <div><h1>{t("Branding & Appearance")}</h1><p>{t("Make the console your own. Preview every change as you work.")}</p></div>
            <div className={styles.saveHint}><Check size={14} /><div><strong>{t("Applies instantly")}</strong><span>{t("Preferences saved in this browser")}</span></div></div>
        </header>

        <div className={styles.summary} aria-label={t("Current appearance")}>
            <div><Palette size={15} /><span>{t("Theme")} <strong>{t(preset.name)}</strong></span></div>
            <div><Monitor size={15} /><span>{t("Mode")} <strong>{mounted ? mode === "system" ? t("System") + " · " + t(resolvedTheme === "dark" ? "Dark" : "Light") : t(mode === "dark" ? "Dark" : "Light") : t("Loading…")}</strong></span></div>
            <div><Type size={15} /><span>{t("Font")} <strong>{t(font.name)}</strong></span></div>
            <div><SlidersHorizontal size={15} /><span>{t("Colors")} <strong>{[theme.accentColor, theme.chartColor].filter(Boolean).length ? t("Custom accents") : t("Preset palette")}</strong></span></div>
        </div>

        <div className={styles.workspace}>
            <div className={styles.controls}>
                <Panel title="Theme & colors" subtitle="A shared visual language for every connected platform.">
                    <div className={styles.panelBody}>
                        <Field title={t("Theme preset")} hint={t("Glass adds layered color and translucent surfaces to the compact Operations style.")}><PresetSelector /><p className={styles.help}>{t("Every preset supports light and dark modes. Your custom accents and typography stay selected.")}</p></Field>
                        <Field title={t("Color mode")}><ColorModeSelector /></Field>
                        <Field title={t("Your palette")} hint={t("Accent colors apply across the console. Leave blank to follow the preset; press Enter or leave a hex field to apply.")}><BrandColors /><p className={styles.help}>{t("Brand accent styles actions and navigation. Chart accent styles the secondary chart series. Health and result colors stay consistent.")}</p></Field>
                    </div>
                </Panel>
                <Panel title="Typography & density" subtitle="Tune readability for the way you work.">
                    <div className={styles.panelBody}>
                        <div className={styles.fontLabel}><label htmlFor="brand-font">{t("Interface font")}</label><select id="brand-font" value={theme.font} onChange={event => setTheme({ ...theme, font: event.target.value as ThemeType["font"] })}>{THEME_FONTS.map(font => <option key={font.value} value={font.value}>{t(font.name)}</option>)}</select></div>
                        <Field title={t("Scale")} hint={t("Compact, default, or large interface sizing.")}><ThemeScaleSelector /></Field>
                        <Field title={t("Corners")} hint={t("Follow the preset or choose a custom radius.")}><ThemeRadiusSelector /></Field>
                    </div>
                </Panel>
                <Panel title="Workspace layout" subtitle="Keep navigation and content comfortable on your screen.">
                    <div className={cn(styles.panelBody, styles.layoutFields)}>
                        <Field title={t("Desktop sidebar")} hint={t("Show labels or keep only icons.")}><SidebarModeSelector /></Field>
                        <Field title={t("Content width")} hint={t("Centered limits wide screens to 1,440 px.")}><ContentLayoutSelector /></Field>
                    </div>
                </Panel>
            </div>
            <aside className={styles.previewColumn} aria-label={t("Appearance preview")}><ThemePreview /></aside>
        </div>

        <Panel title="Section names" subtitle="Use your organization's terminology in the sidebar. Each label can be reset individually." className={styles.sectionNames}>
            <div className={styles.panelBody}><SectionNamesEditor /></div>
        </Panel>
        <div className={styles.resetRow}><div><h2>{t("Restore the default appearance")}</h2><p>{t("Resets the preset, accents, font, scale, corners, and content width. Color mode, sidebar mode, and section names keep their own settings.")}</p></div><ResetThemeButton /></div>
    </div>
}
