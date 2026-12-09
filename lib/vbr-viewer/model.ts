// Open Backup UI v1.5.0
export const viewerResources = {
  jobs: {label:'Jobs',path:'jobs/states',name:'name',type:'type',status:'lastResult',date:'lastRun'},
  sessions: {label:'Sessions',path:'sessions',name:'name',type:'sessionType',status:'state',date:'creationTime'},
  workloads: {label:'Protected workloads',path:'backupObjects',name:'name',type:'type',status:'',date:''},
  backups: {label:'Backups',path:'backups',name:'name',type:'platformName',status:'',date:'creationTime'},
  points: {label:'Restore points',path:'restorePoints',name:'name',type:'platformName',status:'malwareStatus',date:'creationTime'},
} as const
export type ViewerResource = keyof typeof viewerResources
export type ViewerPage = {rows:{id:string;name:string;type:string;status:string;date:string;platform?:string;points?:number;backupId?:string}[];total:number;offset:number}
export type ViewerIdentity = {clientId:string;source:string;expiresAt:number}
export const pageSize = 25
export function isViewerResource(value: string|null): value is ViewerResource {
  return value!==null && Object.prototype.hasOwnProperty.call(viewerResources,value)
}
