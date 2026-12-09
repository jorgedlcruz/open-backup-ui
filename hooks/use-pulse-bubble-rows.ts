// Open Backup UI v1.5.0
'use client'

import { useEffect, useRef, useState } from 'react'
import { readProtectionHistoryBatches } from '@/lib/api/protection-history'
import { createPulseBubbleReader, type PulseBubblePage, type PulseBubbleSelection } from '@/lib/overview/bubble-rows'

export type { PulseBubbleSelection } from '@/lib/overview/bubble-rows'

const empty:PulseBubblePage={rows:[],loading:false,complete:false,partial:false,hasNext:false,warnings:[]}

export function usePulseBubbleRows(selection:PulseBubbleSelection|null,pageIndex:number):PulseBubblePage {
  const key=selection && JSON.stringify({
    day:selection.day,outcome:selection.outcome,mode:selection.mode,days:selection.days,
    sources:[...selection.sources].sort(),categories:[...selection.categories].sort(),sourceCategories:selection.sourceCategories,
    asOf:{vbr:selection.asOf.vbr,vbm:selection.asOf.vbm},expected:selection.expected,summaryComplete:selection.summaryComplete,
  } satisfies PulseBubbleSelection)
  const requestPage=useRef<((page:number)=>void)|null>(null)
  const [view,setView]=useState<{key:string;page:number;value:PulseBubblePage}|null>(null)
  useEffect(()=>{
    if(!key) {setView(null);return}
    const scope:PulseBubbleSelection=JSON.parse(key)
    const controller=new AbortController()
    requestPage.current=createPulseBubbleReader(scope,(source,asOf)=>
      readProtectionHistoryBatches(source,scope.mode,scope.days,{signal:controller.signal,day:scope.day,asOf}),
    controller.signal,(page,value)=>setView({key,page,value}))
    return ()=>{controller.abort();requestPage.current=null}
  },[key])
  useEffect(()=>{requestPage.current?.(pageIndex)},[key,pageIndex])
  if(!key) return empty
  return view?.key===key && view.page===pageIndex ? view.value : {...empty,loading:true}
}
