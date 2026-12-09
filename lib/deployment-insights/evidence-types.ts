// Open Backup UI v1.5.0
export type DeploymentSchedule = {
  runAutomatically?:boolean|null
  daily?:{isEnabled?:boolean|null; dailyKind?:string|null; days?:string[]|null; localTime?:string|null}|null
  periodically?:{isEnabled?:boolean|null; periodicallyKind?:string|null; frequency?:number|null; startTimeWithinAnHour?:number|null; backupWindow?:{days?:{day?:string|null;hours?:string|null}[]|null}|null}|null
  monthly?:{isEnabled?:boolean|null; localTime?:string|null; dayOfMonth?:number|null; dayOfWeek?:string|null; dayNumberInMonth?:string|null; months?:string[]|null}|null
  afterThisJob?:{isEnabled?:boolean|null; jobName?:string|null}|null
  backupWindow?:{isEnabled?:boolean|null}|null
}
export type DeploymentJob = {
  id:string;name:string;type:string;platform:string|null;isDisabled:boolean|null;nextRun:string|null
  schedule:DeploymentSchedule|null;explicitVMs:{id:string;name:string;host:string;diskCount?:number|null}[]
  selectionComplete:boolean;proxyIds?:string[]|null
}
export type DeploymentProxy = {
  id:string;name:string;hostName?:string|null;type:string;online:boolean|null;disabled:boolean|null;maxTasks:number|null;configuredTransport:string|null
}
export type DeploymentSession = {
  id:string;jobId:string;name:string;sessionType?:string|null;startedAt:string;endedAt:string|null;state:string|null;result:string|null
  rate:string|null;bottleneck:string|null;processedBytes:number|null;readBytes:number|null;transferredBytes:number|null
}
export type DeploymentLogRecord = {
  title:string;description:string;startTime:string|null;updateTime:string|null;status:string|null
}
export type DeploymentTaskLog = {
  id:string;sessionId:string;jobId:string;name:string;startedAt:string|null;endedAt:string|null
  rate:string|null;bottleneck:string|null;records:DeploymentLogRecord[];complete:boolean
}
export type DeploymentEvidence = {
  snapshotVersion?:string
  from:string;asOf:string;sourceName:string;scheduleTimeZone?:string|null
  jobs:DeploymentJob[];proxies:DeploymentProxy[];sessions:DeploymentSession[];taskLogs:DeploymentTaskLog[]
  coverage:{
    jobsComplete:boolean;sessionsComplete:boolean;proxiesComplete:boolean
    eligibleSessions:number;sampledSessions:number;eligibleTasks:number;inspectedTasks:number;hasMore:boolean
    failedReads:number;limited:boolean
  }
  warnings:string[]
}
