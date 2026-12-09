// Open Backup UI v1.5.0
import type { Metadata } from 'next'
import { ApplicationViewer } from '@/components/vbr-viewer/application-viewer'
import { getRequestI18n } from '@/lib/i18n/server'
export async function generateMetadata():Promise<Metadata>{
  const {t}=await getRequestI18n()
  return {title:t('VBR application viewer')+' | Open Backup UI'}
}
export default function ViewerPage(){return <ApplicationViewer/>}
