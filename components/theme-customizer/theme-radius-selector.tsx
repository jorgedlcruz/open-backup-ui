"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"
import { useThemeConfig } from "@/components/active-theme"
import { AppearanceOptions } from "./appearance-options"
export function ThemeRadiusSelector() {
    const { t } = useI18n()
    const { theme, setTheme } = useThemeConfig()
    return <AppearanceOptions label={t("Corners")} value={theme.radius} onChange={radius => setTheme({ ...theme, radius })} options={[{ value: "default", label: t("Preset") }, { value: "none", label: t("Square") }, { value: "sm", label: "SM" }, { value: "md", label: "MD" }, { value: "lg", label: "LG" }, { value: "xl", label: "XL" }]} />
}
