'use client'
// Open Backup UI v1.5.0
import type { ComplianceData, SecurityCheck } from '@/lib/security-compliance/model'
import {controlKind} from '@/lib/security-compliance/control-review'
import {ConfigBackupRemediation} from './config-backup-remediation'
import {ControlRemediation} from './control-remediation'
import {PasswordRemediation} from './password-remediation'

export function FindingRemediation({check,data,...rest}:{check:SecurityCheck;data:ComplianceData;disabled:boolean;onApplied:()=>void}) {
  if(check.status!=='Violation')return null
  const kind=controlKind(check.type,data.revision)
  const props={check,sourceKey:data.sourceKey,...rest}
  if(kind)return <ControlRemediation key={data.sourceKey+check.id} kind={kind} {...props}/>
  return <><ConfigBackupRemediation {...props}/><PasswordRemediation {...props}/></>
}
