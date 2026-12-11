// Open Backup UI v1.5.0
import { ForestList } from '@/components/ad-inventory/forest-list'
export default async function Page({params}:{params:Promise<{id:string}>}){return <ForestList id={(await params).id}/>}
