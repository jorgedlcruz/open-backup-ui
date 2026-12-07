// Open Backup UI v1.4.0
import {RecoveryCenterWorkspace} from '@/components/recovery-center/recovery-center-workspace'
import {getRequestI18n} from '@/lib/i18n/server'
import {cacheRefreshMs} from '@/lib/server/cache-settings'
import {cookies} from 'next/headers'
import {usesVbrApplication} from '@/lib/server/selected-vbr-application'
import {ScopedRecoveryCenter} from '@/components/recovery-center/scoped-recovery'

export async function generateMetadata() {
  const {t}=await getRequestI18n()
  return {title:t('Recovery Center')+' | Open Backup UI'}
}
export default async function RecoveryCenterPage({searchParams}:{searchParams:Promise<{name?:string}>}) {
  if (usesVbrApplication(await cookies())) return <ScopedRecoveryCenter/>
  const {name}=await searchParams
  return <RecoveryCenterWorkspace initialSearch={typeof name==='string'?name.slice(0,256):''} refreshMs={cacheRefreshMs()}/>
}
