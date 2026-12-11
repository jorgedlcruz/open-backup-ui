// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { CloudApplianceSetup } from '@/components/cloud-appliances/cloud-appliance-setup'
import { cloudProvider } from '@/lib/cloud-appliances/model'

export default async function Page({params}: {params: Promise<{platform: string}>}) {
  const provider = cloudProvider.safeParse((await params).platform)
  if (!provider.success) notFound()
  return <CloudApplianceSetup key={provider.data} provider={provider.data}/>
}
