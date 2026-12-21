"use client"
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, date } from '@/components/investigation/shared'
import { validId } from '@/lib/investigation/model'
import { entityIssues, statusLabel, type DiscoveredEntity } from '@/lib/protection-groups/model'
import { Badge } from './shared'
import styles from './protection-operations.module.css'

export function EntityDetail({ entity, entities, close }: { entity: DiscoveredEntity | null; entities: DiscoveredEntity[]; close: () => void }) {
  const { t } = useI18n()
  const e = entity, parent = entities.find(p => p.id === e?.parentId)
  return <Dialog open={!!e} onOpenChange={open => { if (!open) close() }}><DialogContent className={styles.entityDialog}><DialogHeader><DialogTitle>{e?.name || t("Discovered entity")}</DialogTitle><DialogDescription>{t("Reported discovery and component evidence for this entity.")}</DialogDescription></DialogHeader>{e && <>
    <div className={styles.detailGrid}><div><h3>{t("Discovery & identity")}</h3><dl className={styles.facts}>
      <div><dt>{t("Entity type")}</dt><dd>{t(statusLabel(e.type))}</dd></div><div><dt>{t("Entity ID")}</dt><dd><code>{e.id}</code></dd></div>
      <div><dt>{t("Parent")}</dt><dd>{parent?.name || (validId(e.parentId) ? e.parentId : t("Not reported"))}</dd></div>
      <div><dt>{t("Operating system")}</dt><dd>{e.operatingSystemVersion || e.operatingSystem || t("Not reported")} {e.operatingSystemPlatform}</dd></div>
      <div><dt>{t("IP addresses")}</dt><dd>{e.ipAddresses?.join(', ') || t("Not reported")}</dd></div>
      <div><dt>{t("Last agent connection")}</dt><dd>{date(e.lastConnected)}</dd></div>
    </dl></div><div><h3>{t("Agent & components")}</h3>{e.type === 'Computer' ? <dl className={styles.facts}>
      <div><dt>{t("Computer connectivity")}</dt><dd><Badge value={e.state}/></dd></div>
      <div><dt>{t("Agent")}</dt><dd><Badge value={e.agentStatus}/><div className={styles.muted}>{e.agentVersion || t("Version not reported")}</div></dd></div>
      <div><dt>{t("CBT driver")}</dt><dd><Badge value={e.driverStatus}/><div className={styles.muted}>{e.driverVersion || t("Version not reported")}</div></dd></div>
      <div><dt>{t("Certificate trust")}</dt><dd><Badge value={e.isTrusted === true ? 'Trusted' : e.isTrusted === false ? 'Not trusted' : 'Not reported'} tone={e.isTrusted === false ? 'warning' : 'neutral'}/></dd></div>
      <div><dt>{t("Reboot requirement")}</dt><dd>{entityIssues(e).reboot ? t("Required") : e.rebootRequired === false ? t("Not required") : t("Not reported")}</dd></div>
    </dl> : <Empty>{t("Computer health fields do not apply to this container.")}</Empty>}</div></div>
    {e.type === 'Computer' && <><h3>{t("Application plug-ins")}</h3>{e.plugins?.length ? e.plugins.map((p,i) => <div key={i} className={styles.plugin}><div>{p.type || t("Type not reported")}<small>{p.version || t("Version not reported")}</small></div><Badge value={p.status}/></div>) : <p className={styles.muted}>{e.plugins ? t("No plug-ins returned.") : t("Plug-in inventory not reported.")}</p>}
      <h3>{t("Embedded recovery media")}</h3><p><Badge value={e.embeddedRecoveryMediaState?.state}/></p><p className={styles.muted}>{t("Updated")} {date(e.embeddedRecoveryMediaState?.lastUpdateDate)}</p>{e.embeddedRecoveryMediaState?.message && <p className="text-sm break-words">{e.embeddedRecoveryMediaState.message}</p>}
    </>}
  </>}</DialogContent></Dialog>
}
