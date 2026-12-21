// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { JobsConsole } from '@/components/vbm-jobs/jobs-console'
export const dynamic='force-dynamic'
export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `Microsoft 365 · ${t('Backup Jobs')} | ${t('Operations')}` }
}
export default async function Page({searchParams}:{searchParams:Promise<{organizationId?:string;repositoryId?:string}>}) {const params=await searchParams,organizationId=typeof params.organizationId==='string' ? params.organizationId:'',repositoryId=typeof params.repositoryId==='string' ? params.repositoryId:'';return <JobsConsole key={`${organizationId}:${repositoryId}`} organizationId={organizationId} repositoryId={repositoryId}/>}
