# VBR Protection Lens operator guide

Open **Veeam Backup & Replication → Protection Lens → Overview** to check the latest job results, work in progress and repository health for the connected VBR source. Start with **Successful jobs** to compare with the **Last Result** column in VBR. Use **Protection activity** to review individual runs over time.

## Protection Lens navigation

| Lens | What to open it for |
| --- | --- |
| **Overview** | Compare current job results with recent session activity and identify repositories that need attention. |
| **Job Operations** | Filter the current job queue and inspect the session behind a result. |
| **Capacity Watch** | Find offline repositories and those approaching capacity, then inspect their direct job targets. |
| **Capacity Forecast** | Compare measured volume growth with retained backup-file demand and model a retention change. |
| **Deployment insights** | Compare planned and observed backup windows, then investigate the data-path stage that slowed a job. |

The **Lens** switcher and sidebar open each view directly. Select **Make default** in the switcher to choose which view opens when you enter Protection Lens. The preference belongs to the current browser. Protection Pulse is a separate cross-platform overview with its own time filters and definition of daily success. [Protection Pulse and its metrics](releases/v1.4.0.md#protection-pulse)

## API evidence and metric definitions

| Metric | Meaning |
| --- | --- |
| **Successful jobs** | One latest result per job, across all dates. The numerator counts jobs whose last result is Success. The denominator counts jobs with a known Success, Warning or Failed result. A running or disabled job can still have a previous result. A dash means the inventory is unavailable or partial, or that there are no known results. Select the tile to open the successful jobs in the queue. |
| **Protection activity** | Each completed protection session in the selected 24-hour, 7-day or 30-day window counts once, including retries. The success rate is successful sessions divided by sessions with a Success, Warning or Failed result. Runs are grouped by start time. Backup, copy, replication and supported endpoint and cloud protection session types contribute. Restore and maintenance activities are outside this measure. |
| **Jobs needing attention** | Jobs whose last result is Failed or Warning and whose current state is outside Starting, Running and Stopping. An active retry appears under **Active jobs**. A disabled job can also need attention. |
| **Repositories at risk** | Repositories reported offline, at least 90% used (critical), at least 80% used (low space), or outdated. Capacity Watch ranks these conditions in that order. A repository with missing or invalid capacity can show an unknown utilization. |

For example, a backup job may have a successful latest result while its session records a warning because email reporting failed. Compare the job name, run time and session result message. The Lens chart counts only successful sessions in its numerator. Pulse’s **Succeeded or warning** calendar combines both outcomes.

### Partial history, permissions and refresh

**Partial visibility** identifies which collection is incomplete. Overview reads job states, session history, repository states and security checks independently. Job Operations can show the loaded rows even when the estate-wide **Successful jobs** ratio is unavailable. A **partial history** percentage on the activity chart describes the completed sessions that were loaded. A complete, empty time window has no session success rate.

The operations snapshot reads up to 5,000 jobs, 5,000 repositories and 4,000 recent session records. Session records are read newest first and can include activities outside the protection chart. If a longer history is partial, select a shorter window to inspect the latest runs. The session reader requests the newest API revision the source supports. A VBR application registration can see only the records its role permits.

Overview, Job Operations and Capacity Watch refresh every minute while visible. Check the source and snapshot time in the footer. **Previous snapshot** means the last refresh failed. The history selector changes the session evidence, while job and repository state always describe the latest observation.

## Job Operations

Choose **Failed jobs**, **Jobs with warnings**, **Active jobs** or **Disabled jobs** to filter the queue. Each tile also clears the current search. Search by job name, type or repository, open a row to inspect its recent session evidence, or export the matching loaded jobs to CSV.

Open a job investigation for 7, 30 or 90 days of history. Select a run to compare workload results, durations, error messages and reported processing rates. The session log covers the run as a whole. Workload logs can explain which disk, proxy or other component produced a warning. Use the severity and text filters before exporting log records.

Use the standalone session link to share an exact run. The retry chain connects attempts by the original-session identifier reported by VBR. A missing original or incomplete history is labelled. Job actions depend on the job type and the connected role. Choosing **Retry** operates on the current job.

## Deployment insights

Choose the workload type, an individual job if needed, and the last 24 hours, 3 days or 7 days. The calendars, bottleneck charts, recommendations and drill-downs follow that scope. Detailed workload logs and disk counts are collected progressively and cached. Check the observation time when comparing a saved view with a run just completed.

1. **Find an overlap.** Compare scheduled starts with the observed start and duration of individual runs. Open the affected job or session to establish whether it actually waited for infrastructure.
2. **Identify the stage.** In **Session bottlenecks**, **Average stage load** first averages measured tasks within each session, then gives each reporting session equal weight. **Primary bottleneck** shows the share of sessions with a known primary stage. Missing stages remain unreported. VMware, agent, file and Entra ID jobs use different data paths.
3. **Check for a recurring proxy.** Select the count under **VMware proxy** in **Backup data path**. Follow a job to its matching sessions. Compare the proxy and SAN, HotAdd or NBD transport observed in workload logs with the processing speed reported for the whole run. A session can use more than one proxy or transport.
4. **Compare a change.** Use the VMware scenario to compare available configured slots with observed disk demand or to model a different transport rate. A configured task limit is a ceiling. Wait messages, measured rates and overlapping actual runs help establish whether more capacity or a schedule change would help.

## Capacity Watch

Select a headline figure to filter the repository grid. **Reported capacity** and **Reported free space** use measurable repositories and exclude known scale-out parents to avoid counting both a parent and its extents. Multiple repositories can share a physical volume. A subtotal indicates incomplete measurements. A measured zero free space is shown as zero.

Inspect a repository to see the reported state and jobs that directly target its repository ID. For a scale-out repository, inspect extent and tier membership separately. Under **Backup Infrastructure**, the proxy and managed-server views show configured transport, task limits, availability, component update state and explicit role assignments.

## Capacity Forecast Lens

Choose a repository and a 30-, 60- or 90-day horizon. The **volume** forecast uses capacity observations collected over time. It needs three daily readings across at least 48 hours and resets its trend after a capacity resize. The **file** scenario uses retained backup files, recent increment sizes and the applicable job schedule and retention policy. Files that have already expired cannot contribute to its history. Fast Clone can allow multiple files to share disk blocks.

The file model supports eligible forward-incremental vSphere and Hyper-V chains. Adjust increment size or retention locally to see their effect. Inspect the consumer grid for workloads with incomplete chain, size or policy evidence. Projected daily peak describes demand before expirations. Scheduling and shared storage affect how much of that demand coincides.

### Capacity collection and storage investigation

The capacity collector attempts a volume reading every 15 minutes on a running, persistent app instance. Capacity Forecast keeps a separate planning cache per authenticated source and principal. Saved sources can refresh in the background at the reporting interval configured in **Settings → Data cache** (60 minutes by default). Check the last successful observation before interpreting a forecast. [Collector setup, data persistence and refresh](deployment.md#capacity-collection)

- **Retention & immutability** separates short-term retention, GFS, chain dependencies and estimated holds. Whole-file sizes count each unique file once. Actual unlock times depend on storage-level locks and earlier policy settings.
- **Backup hygiene** compares the latest retained point with the chosen recovery-age threshold. Review the link to the protecting job, whether automatic runs are disabled, and whether inventory coverage is complete. Imported and archive backups can legitimately lack a current job reference.

## Recovery-point implementation details

In **Protected Data**, open the workload and choose a restore point from the list or calendar. Inspect the creation time, repository, producing job or session, reported malware status, GFS tags and supported recovery operations. A recovery point with no reported scan time has unknown scan recency. Multiple repository IDs identify distinct locations but can share an underlying failure domain. [Recovery Center workflows](recovery-center-workflows.md)

A workload may have several backup copies. Keep the backup ID with the workload ID when sharing a scoped investigation. Matching whole backup files are counted once by file ID, and a partial byte total covers only the known files. A displayed file size can include data shared by other workloads or restore points.

### Protected data and HexMap

Use **Grid** to compare individual backup records and **HexMap** to find records outside a chosen recovery-point objective. The two views share their filters. Each tile represents one workload in one backup. Its recovery age uses the creation time of a matching point. Missing timestamps, missing restore points and a failed last run have distinct states. A workload can have a recent point in one copy and an overdue point in another.

### Virtual infrastructure inventory

Use **Inventory → Virtual Infrastructure** for the production VM hierarchy and scoped protection evidence. A VM can appear in more than one backup. Inspect each copy for its restore points and recent results. Missing relationships or partial backup reads leave the protection status unknown. For agents, **Physical and Cloud** shows protection groups, discovery runs, computer connectivity and deployment or upgrade status.

### Unstructured data inventory

Select a file share, file server or object-storage source to inspect its configured proxy, cache repository, included paths or containers, and linked backup jobs. An assigned job and a retained backup are separate observations. Follow the linked job or backup copy to see results and restore points.

## Related operations views

| Area | Operator workflow |
| --- | --- |
| **Protection Topology** | Trace a workload to its job, backup, repository and infrastructure dependencies. Inspect the evidence behind the connection. [Protection Topology guide](protection-topology.md) |
| **Ransomware Detection** | Start with the reported event time, affected object and available scan evidence. Distinguish active findings from historical events before following a workload to its backup. |
| **Microsoft 365 Dashboard and Backup Jobs** | Compare each job’s latest result with individual session statuses and, where available, log entries for Exchange, OneDrive, SharePoint or Teams. Inspect the named organization and repository before investigating an affected workload. |
| **Microsoft 365 Protected Objects and Organizations** | Compare retained users, groups, sites and teams by organization. Licensed-user backup status is a separate measure. Open the object’s point in grid or calendar view for content type, job, copy and archive details. |
| **Microsoft 365 repositories, proxies and licensing** | Inspect local cache capacity and object-storage quota independently. Follow the repository or proxy to its affected jobs, or use Licensing to inspect individual consumers. |
| **Veeam ONE Alarms and Reports** | Inspect a current alarm’s affected entity, history, knowledge and resolution comments. Open a report definition to choose parameters, then run it to see the reported sections and their data. |
| **Settings** | Data Sources shows connection health for each product. In Identity, inspect VBR users, roles and application registrations. The connected role determines which management actions are available. [Deployment and access](deployment.md) |
