// Open Backup UI v1.5.0
export type McpPlatform = 'vbr' | 'vbm' | 'one' | 'vro'

export interface McpDataset {
  platform: McpPlatform
  name: string
  description: string
  path: string
  collection: string
  fields: string
  singleton?: boolean
  completeKey?: string
  /** A continuation value or true means the upstream snapshot has additional pages. */
  moreKey?: string
}

// These are existing application reads. Each dataset selects only operational
// fields, even if the underlying route also serves administrative controls.
export const datasets: readonly McpDataset[] = [
  {platform:'vbr', name:'vbr_backup_records', description:'Backup coverage by workload and backup copy', path:'/api/vbr/protected-data', collection:'data', completeKey:'objectsComplete', fields:'id name type platformName backupId jobId jobName repositoryId repositoryName restorePointsCount lastRunFailed size'},
  {platform:'vbr', name:'vbr_backup_inventory', description:'Backup sets, originating jobs and repositories', path:'/api/vbr/protected-data', collection:'backups', fields:'id name type platformName jobId repositoryId repositoryName objectsCount creationTime'},
  {platform:'vbr', name:'vbr_virtual_inventory', description:'Virtual infrastructure, hosts and virtual machines', path:'/api/vbr/virtual-infrastructure', collection:'inventory', fields:'objectId name platform hostName type parentObjectId powerState isEnabled size'},
  {platform:'vbr', name:'vbr_protection_groups', description:'Agent protection groups', path:'/api/vbr/protection-groups', collection:'groups', fields:'id name type isDisabled'},
  {platform:'vbr', name:'vbr_discovered_computers', description:'Discovered agent-managed computers', path:'/api/vbr/protection-groups', collection:'entities', fields:'id name type state agentStatus agentVersion operatingSystem operatingSystemPlatform lastConnected protectionGroupId'},
  {platform:'vbr', name:'vbr_entra_tenants', description:'Microsoft Entra tenants and their latest backup job', path:'/api/vbr/entra-inventory', collection:'tenants', completeKey:'tenantInventoryComplete', fields:'id name region cacheRepositoryName lastRun.jobId lastRun.jobName lastRun.time lastRun.result'},
  {platform:'vbr', name:'vbr_entra_protection', description:'Entra backup jobs and most recent tenant recovery point', path:'/api/vbr/entra-inventory', collection:'', singleton:true, fields:'backupJobCount jobsAvailable jobsComplete restorePointsAvailable latestRestorePoint.id latestRestorePoint.name latestRestorePoint.creationTime'},
  {platform:'vbr', name:'vbr_unstructured_servers', description:'Unstructured data sources', path:'/api/vbr/unstructured-data', collection:'servers', fields:'id name type'},
  {platform:'vbr', name:'vbr_managed_servers', description:'Managed servers and update status', path:'/api/vbr/managed-servers', collection:'servers', fields:'id name type status updatesState autoUpdateDeadline isBackupServer isVBRLinuxAppliance parentHostName'},
  {platform:'vbr', name:'vbr_proxies', description:'Backup proxy availability and host assignment', path:'/api/vbr/proxies', collection:'states', fields:'id name type hostId hostName isOnline isDisabled isOutOfDate'},
  {platform:'vbr', name:'vbr_repositories', description:'Repository capacity, free space and availability', path:'/api/vbr/repositories', collection:'states', fields:'id name type capacityGB freeGB usedSpaceGB isOnline isOutOfDate'},
  {platform:'vbr', name:'vbr_scale_out_repositories', description:'Scale-out repository capacity and archive tier settings', path:'/api/vbr/repositories', collection:'scaleOuts', fields:'id name capacityTier.isEnabled capacityTier.copyPolicyEnabled capacityTier.movePolicyEnabled capacityTier.operationalRestorePeriodDays archiveTier.isEnabled'},
  {platform:'vbr', name:'vbr_retention_policies', description:'Job retention, GFS, schedules and backup mode', path:'/api/vbr/forecast', collection:'policies', fields:'id name type isDisabled schedule.runAutomatically schedule.daily.isEnabled schedule.daily.dailyKind schedule.periodically.isEnabled schedule.continuously.isEnabled storage.backupRepositoryId storage.retentionPolicy.type storage.retentionPolicy.quantity storage.gfsPolicy.isEnabled storage.advancedSettings.backupModeType'},
  {platform:'vbr', name:'vbr_capacity_history', description:'Observed capacity and free space per repository over time', path:'/api/vbr/forecast', collection:'observations', completeKey:'historyAvailable', fields:'id at capacityGB freeGB'},
  {platform:'vbr', name:'vbr_topology', description:'Workload to backup job to repository relationships', path:'/api/vbr/topology', collection:'paths', fields:'workloadId jobId repositoryId backupId backupName'},
  {platform:'vbr', name:'vbr_malware_events', description:'Ransomware detection events with affected machines and severity', path:'/api/vbr/ransomware', collection:'events', fields:'id type detectionTimeUtc creationTimeUtc state severity source engine machine.displayName machine.backupObjectId machine.restorePointId'},
  {platform:'vbr', name:'vbr_anomalies', description:'Backup data-reduction anomaly indicators', path:'/api/vbr/ransomware', collection:'anomalies', fields:'id vmName sessionId sessionName jobId creationTime severity score readSize transferredSize dedupeRatio'},
  {platform:'vbr', name:'vbr_security_checks', description:'Security analyzer best practice results', path:'/api/vbr/operations?range=24h', collection:'security', fields:'id bestPractice status'},
  {platform:'vbr', name:'vbr_license', description:'License usage, edition and expiration', path:'/api/vbr/licensing', collection:'vbr', singleton:true, fields:'status type edition expirationDate supportExpirationDate instanceLicenseSummary.licensedInstancesNumber instanceLicenseSummary.usedInstancesNumber socketLicenseSummary.licensedSocketsNumber socketLicenseSummary.usedSocketsNumber capacityLicenseSummary.licensedCapacityTb capacityLicenseSummary.usedCapacityTb'},
  {platform:'vbm', name:'vb365_organizations', description:'Microsoft 365 organizations and services', path:'/api/vbm/organization-operations', collection:'organizations', fields:'id name type region isExchangeOnline isSharePointOnline isTeamsOnline'},
  {platform:'vbm', name:'vb365_service_health', description:'Microsoft 365 backup service version and health', path:'/api/vbm/operations?days=7', collection:'', singleton:true, fields:'health.status version.version'},
  {platform:'vbm', name:'vb365_protected_objects', description:'Protected Microsoft 365 users, sites, teams and groups with point counts and latest backup time', path:'/api/vbm/protected-operations', collection:'objects', fields:'id name displayName type organizationId accountType summary.count summary.latest summary.available summary.complete summary.copies summary.archives'},
  {platform:'vbm', name:'vb365_repositories', description:'Repository capacity, maintenance, retention and immutability', path:'/api/vbm/repository-operations', collection:'repositories', fields:'id name capacityBytes freeSpaceBytes isOutdated isOutOfSync isOutOfOrder maintenanceMode retentionType retentionPeriodType objectStorage.type objectStorage.usedSpaceBytes objectStorage.freeSpaceBytes objectStorage.enableImmutability objectStorage.immutabilityPeriodDays'},
  {platform:'vbm', name:'vb365_proxies', description:'Proxy health, maintenance and utilization', path:'/api/vbm/proxy-operations', collection:'proxies', fields:'id hostName type operatingSystem status maintenanceModeState cpuUsagePercent memoryUsagePercent version proxyPoolId threadsNumber isOutdated'},
  {platform:'vbm', name:'vb365_license', description:'Licensed and used Microsoft 365 seats and expiry', path:'/api/vbm/licensing', collection:'vbm', singleton:true, fields:'status type package licenseExpires gracePeriodExpires totalNumber usedNumber newNumber'},
  {platform:'one', name:'one_report_catalog', description:'Available Veeam ONE reports and report packs', path:'/api/one/reports', collection:'templates', fields:'id uid name packId pack infrastructure embedded offline views'},
]
