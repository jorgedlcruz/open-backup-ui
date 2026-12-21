'use client'
// Open Backup UI v1.6.0

import { Trans, useI18n } from '@/components/providers/i18n-provider'
import { useCallback } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Loading, useEvidence } from '@/components/investigation/shared'
import { assignedPermissions, assignments, isGroup, roleKind, yesNo, type RoleDetail, type RoleRow, type Snapshot, type User } from '@/lib/identity/model'
import { principalLabel, Flag, identityRequest, PermissionList } from './shared'
import styles from './identity.module.css'

export function RoleDialog({ role, snapshot, onClose }: { role: RoleRow; snapshot: Snapshot; onClose: () => void }) {
  const { t } = useI18n()
  const load = useCallback((signal: AbortSignal) => identityRequest(`?roleId=${encodeURIComponent(role.id)}&sourceKey=${snapshot.sourceKey}`, signal) as Promise<RoleDetail>, [role.id, snapshot.sourceKey])
  const { data, loading, error } = useEvidence(load, 0)
  const assigned = assignments(role, snapshot.users)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto ph-no-capture"><DialogHeader><DialogTitle>{role.name || role.id}</DialogTitle><DialogDescription>{role.description || t("No role description reported.")}</DialogDescription></DialogHeader>
    {loading ? <Loading>{t("Reading role permissions and scope…")}</Loading> : error || !data ? <div role="alert" className={styles.callout}>{error ? t(error) : t("Role details are unavailable.")}</div> : <>
      <dl className={styles.detailFacts}><div><dt>{t("Role kind")}</dt><dd>{t(roleKind(data.role))}</dd></div><div><dt>{t("Explicit assignments")}</dt><dd>{assigned.users.length}{!assigned.complete && " " + t("or more")} {t("users/groups")}</dd></div><div><dt>{t("Role ID")}</dt><dd>{data.role.id}</dd></div><div><dt>{t("Source")}</dt><dd>{snapshot.sourceName}</dd></div></dl>
      <div className={styles.assignmentList}><h3>{t("Assigned users & groups")}</h3>{assigned.users.map(user => <span key={user.id}>{user.name || user.id}</span>)}{!assigned.users.length && <p className={styles.hint}>{assigned.complete ? t("No explicit assignments in the returned inventory.") : t("Assignments are unknown because account evidence is incomplete.")}</p>}<Button variant="outline" size="sm" asChild><Link href={`/settings/identity/users?role=${role.id}`}>{t("Investigate assigned accounts")}</Link></Button></div>
      <h3 className={styles.sectionTitle}>{t("Permission inventory")}</h3>{data.permissions.error && <p className={styles.callout}>{data.permissions.error}</p>}<PermissionList permissions={data.permissions.data} complete={data.permissions.complete} name="identity-role" />
      <h3 className={styles.sectionTitle}>{t("Access scopes")}</h3>{data.scopes.error && <p className={styles.callout}>{data.scopes.error}</p>}{data.role.isBuiltIn === true ? <p className={styles.hint}>{t("This is a built-in role. The custom-role scope resource does not apply.")}</p> : <div className={styles.scopes}>{data.scopes.data.map(scope => <article key={scope.name}><h4>{scope.name}</h4><strong>{scope.value}</strong><p>{scope.detail}</p></article>)}</div>}
      <p className={styles.hint}>{t("Scope entries are summarized. Permission names alone do not prove access to every workload; VBR evaluates role scopes and group membership.")}</p>
    </>}<div className={styles.dialogEnd}><Button variant="outline" onClick={onClose}><Trans>{"Close"}</Trans></Button></div>
  </DialogContent></Dialog>
}
export function UserDialog({ user, snapshot, onClose, onRole }: { user: User; snapshot: Snapshot; onClose: () => void; onRole: (role: RoleRow) => void }) {
  const { t } = useI18n()
  const grants = assignedPermissions(user, snapshot.roles.data)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto ph-no-capture"><DialogHeader><DialogTitle>{user.name || user.id}</DialogTitle><DialogDescription>{t("Account evidence from")} {snapshot.sourceName}. Group members and directory status are not expanded.</DialogDescription></DialogHeader>
    <dl className={styles.detailFacts}><div><dt>{t("Principal type")}</dt><dd>{user.type ? principalLabel(t, user.type) : t("Unknown")}{isGroup(user) && " · " + t("Group")}</dd></div><div><dt>{t("MFA enabled (API)")}</dt><dd><Flag value={user.mfaEnabled} /></dd></div><div><dt>{t("Service account")}</dt><dd>{t(yesNo(user.isServiceAccount))}</dd></div><div><dt>{t("Account enabled flag")}</dt><dd>{user.enabled === null ? t("Not reported by this API") : t(yesNo(user.enabled))}</dd></div><div><dt>{t("Account ID")}</dt><dd>{user.id}</dd></div><div><dt>{t("Assigned roles")}</dt><dd>{user.roles === null ? t("Unknown") : user.roles.length}</dd></div></dl>
    <div className={styles.assignmentList}><h3>{t("Role assignments")}</h3>{user.roles?.map(role => { const match = snapshot.roles.data.find(item => item.id === role.id); return <Button key={role.id} variant="outline" size="sm" disabled={!match} onClick={() => { if (match) onRole(match) }}>{role.name || role.id}</Button> })}{user.roles?.length === 0 && <p>{t("No roles reported.")}</p>}</div>
    <h3 className={styles.sectionTitle}>{t("Permissions from assigned roles")}</h3><p className={styles.hint}>{t("This union deduplicates reported permission names. It does not expand group membership, operating-system administrator access, or custom resource scopes.")}</p><PermissionList permissions={grants.permissions} complete={grants.complete} name="identity-account" />
    <div className={styles.dialogEnd}><Button variant="outline" onClick={onClose}><Trans>{"Close"}</Trans></Button></div>
  </DialogContent></Dialog>
}
