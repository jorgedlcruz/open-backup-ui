"use client";
// Open Backup UI v1.6.0

import { DEFAULT_THEME, THEMES } from "@/lib/themes";
import { useI18n } from "@/components/providers/i18n-provider";
import type { CSSProperties } from "react";
import { Check } from "lucide-react";
import { useThemeConfig } from "@/components/active-theme";
import styles from "./preset-selector.module.css";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from "@/components/ui/select";


export function PresetSelector() {
    const { theme, setTheme } = useThemeConfig();
    const { t } = useI18n();

    const handlePreset = (value: string) => {
        setTheme({ ...theme, preset: value });
    };

    return (
        <div className="flex flex-col gap-3 pt-2">
            <div className={styles.gallery} role="group" aria-label={t("Glass themes")}>
                {THEMES.filter(preset => preset.value.startsWith("glass-")).map(preset => (
                    <button
                        key={preset.value}
                        type="button"
                        className={styles.preset}
                        aria-label={t("Apply {label}", { label: t(preset.name) })}
                        aria-pressed={theme.preset === preset.value}
                        onClick={() => handlePreset(preset.value)}
                        style={{ "--swatch-accent": preset.colors[0], "--swatch-middle": preset.colors[1], "--swatch-glow": preset.colors[2] } as CSSProperties}
                    >
                        <span className={styles.scene} aria-hidden="true">
                            <span className={styles.miniNav}><i /><i /><i /></span>
                            <span className={styles.miniMain}>
                                <span className={styles.miniTitle} />
                                <span className={styles.miniMetrics}><i /><i /><i /></span>
                                <span className={styles.miniChart}>
                                    <svg viewBox="0 0 100 28" fill="none"><path d="M0 24 C12 24 10 15 24 17 S40 24 49 13 S65 22 75 9 S90 12 100 3" /></svg>
                                </span>
                            </span>
                            {theme.preset === preset.value && <span className={styles.selectedMark}><Check size={11} strokeWidth={3} /></span>}
                        </span>
                        <span className={styles.name}>{t(preset.name.replace("Glass ", ""))}{preset.value === DEFAULT_THEME.preset && ` · ${t("Default")}`}</span>
                        <span className={styles.description}>{preset.value === "glass-ocean" ? t("Blue & cyan") : preset.value === "glass-forest" ? t("Emerald & teal") : t("Violet & rose")}</span>
                    </button>
                ))}
            </div>
            <Select value={theme.preset} onValueChange={(value) => handlePreset(value)}>
                <SelectTrigger className="w-full" aria-label={t("Theme preset")}>
                    <SelectValue placeholder={t("Select a theme")} />
                </SelectTrigger>
                <SelectContent align="end">
                    {THEMES.map((theme) => (
                        <SelectItem key={theme.name} value={theme.value}>
                            <div className="flex items-center gap-2">
                                <div className="flex shrink-0 gap-1">
                                    {theme.colors.map((color, key) => (
                                        <span
                                            key={key}
                                            className="size-2 rounded-full"
                                            style={{ backgroundColor: color }}></span>
                                    ))}
                                </div>
                                {t(theme.name)}{theme.value === DEFAULT_THEME.preset && ` · ${t("Default")}`}
                            </div>
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}
