// Open Backup UI v1.5.0
import { ApplicationsConsole } from '@/components/identity/applications-console'
import { getRequestI18n } from '@/lib/i18n/server'
export async function generateMetadata(){
  const {t}=await getRequestI18n()
  return {title:t('Applications')+' · '+t('Settings')}
}
export default function ApplicationsPage(){return <ApplicationsConsole/>}
