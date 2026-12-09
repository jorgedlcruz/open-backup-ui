// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { CloudAppliances } from '@/components/cloud-appliances/cloud-appliances'
import { cloudProvider } from '@/lib/cloud-appliances/model'

export default async function Page({params}: {params: Promise<{platform: string}>}) {
  const provider = cloudProvider.safeParse((await params).platform)
  if (!provider.success) notFound()
  return <CloudAppliances key={provider.data} provider={provider.data}/>
}
