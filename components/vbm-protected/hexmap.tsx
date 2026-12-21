'use client'
// Open Backup UI v1.6.0
import { useVbmPresentation } from '@/components/vbm-jobs/presentation'
import { useState } from 'react'
import { protectionColors as colors, protectionTextColors, protectionStatusLabel } from '@/lib/protected-data/colors'
import { Empty,Pager } from '@/components/investigation/shared'
import { freshness,coverage,name,countLabel,type Row } from '@/lib/vbm-protected/model'
import styles from '@/components/protected-data/protected-data-operations.module.css'
import local from './recovery-entry.module.css'
export function HexMap({rows,hours,now,mode,onSelect}:{rows:Row[];hours:number;now:number;mode:'rpo'|'coverage';onSelect:(row:Row)=>void}) {
  const { t, localLabel } = useVbmPresentation()

  const [page,setPage]=useState(0),current=Math.min(page,Math.max(0,Math.ceil(rows.length/240)-1)),shown=rows.slice(current*240,(current+1)*240)
  const status=(row:Row)=>mode==='rpo' ? freshness(row.summary,hours,now):coverage(row.summary)
  const labels=mode==='rpo' ? ['Within threshold','Outside threshold','No restore points','Unknown']:['Restore points available','No restore points','Unknown']
  const columns=Math.max(1,Math.ceil(Math.sqrt(shown.length*1.5))),height=Math.ceil(shown.length/columns)*31+16,width=columns*36+20
  return <><div className={styles.legend}>{labels.map(label=><span key={label} style={{display:'inline-flex',gap:7,alignItems:'center'}}><i style={{background:colors[label]}}/>{t(protectionStatusLabel(label))} <strong>{rows.filter(row=>status(row)===label).length}</strong></span>)}</div>{shown.length ? <div className={styles.map}><svg viewBox={`-22 -23 ${width} ${height}`} role="group" aria-label={t("Microsoft 365 protected objects HexMap")}>{shown.map((row,index)=>{const line=Math.floor(index/columns),value=status(row);return <g key={row.key} transform={`translate(${index%columns*36+(line%2 ? 18:0)},${line*31})`} role="button" tabIndex={0} className={styles.hex} style={{fill:colors[value]}} aria-label={t("{name} · {type} · {state} · {count} restore points", { name: name(row), type: localLabel(row.type), state: t(protectionStatusLabel(value)), count: localLabel(countLabel(row.summary)) })} onClick={()=>onSelect(row)} onKeyDown={event=>{if(event.key==='Enter' || event.key===' '){event.preventDefault();onSelect(row)}}}><title>{name(row)} · {localLabel(row.type)} · {t(protectionStatusLabel(value))} · {localLabel(countLabel(row.summary))} {t("Retained restore points")}</title><polygon points="0,-20 17.32,-10 17.32,10 0,20 -17.32,10 -17.32,-10"/><foreignObject x={-15} y={-4} width={30} height={8} aria-hidden="true" style={{pointerEvents:'none'}}><div className={local.hexName} style={{color:protectionTextColors[value]}}>{name(row)}</div></foreignObject></g>})}</svg></div>:<Empty>{t("No objects match these filters.")}</Empty>}<Pager page={current} count={rows.length} size={240} onChange={setPage} label="HexMap objects"/><p className={styles.summary}>{t("One hexagon per protected object. Hover or focus to see its full name and retained restore-point count. Select a hexagon to investigate.")}</p></>
}
