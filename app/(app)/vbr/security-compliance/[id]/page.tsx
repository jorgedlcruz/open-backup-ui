// Open Backup UI v1.4.0
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { CompliancePage } from '@/components/security-compliance/compliance-page'

export const metadata = {title:'Security check'}
export default async function Page({params}:{params:Promise<{id:string}>}) {
  const {id} = await params
  if (!z.string().uuid().safeParse(id).success) notFound()
  return <CompliancePage id={id}/>
}
