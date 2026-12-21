"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"
import { useThemeConfig } from "@/components/active-theme"
import { AppearanceOptions } from "./appearance-options"
export function ThemeScaleSelector() {
    const { t } = useI18n()
    const { theme, setTheme } = useThemeConfig()
    return <AppearanceOptions label={t("Scale")} value={theme.scale} onChange={scale => setTheme({ ...theme, scale })} options={[{ value: "none", label: t("Default") }, { value: "sm", label: t("Compact") }, { value: "lg", label: t("Large") }]} />
}
