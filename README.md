# Open Backup UI

**A community operations and recovery console for Veeam environments.**

Follow a backup from its schedule to a recoverable file. Use **Workload Atlas** and **Job Atlas** for Veeam Backup & Replication, restore Microsoft 365 items, or connect directly to Veeam Backup for Microsoft Azure and compare your protection plans with actual Azure charges.

[v1.6.0 release notes and screenshots](docs/releases/v1.6.0.md) · [v1.5.0 release notes and screenshots](docs/releases/v1.5.0.md) · [Get started](#get-started) · [Connect an MCP client](docs/deployment.md#connect-an-mcp-client) · [Changelog](CHANGELOG.md)

> [!IMPORTANT]
> This is an independent, community-maintained project, not an official or vendor-supported product. It is provided as-is, without support obligations or SLAs. Test in a lab and review access controls before connecting production systems. Vendor names are used for identification only.

## New in v1.6.0

**Veeam Backup for Microsoft Azure is now a standalone data source.** On **Connect**, select the Azure appliance and sign in with its HTTPS address and account. You can create VM policies, investigate missed backups and recover data without configuring VBR.

### Cost Atlas puts the forecast next to actual Azure charges

**Which region is costing more than expected?** In the lab below, the two regions together came in below the forecast for 19–20 December. West US 3 still spent about **$0.30 against $0.22 predicted**. Select the amber marker, filter by policy and follow the difference into the daily chart.

![Cost Atlas compares the forecast with matched Azure charges for 19–20 December. West US 3 is about $0.08 over forecast while UK West is below it.](docs/releases/images/v1.6.0/cost-atlas.png)

- **Plan by workload.** Break down the **$32.95 monthly estimate** into snapshots, backups, archive, network traffic and transactions. Explore the objects behind a region, project a year at the current rate or review retention and archive options by policy.
- **Compare the same days.** Add optional [read-only Azure access](docs/releases/v1.6.0.md#read-only-azure-access) to bring in actual month-to-date, pre-tax charges from Azure Cost Management. Cost Atlas compares daily predictions and matched charges on completed UTC days in compatible currencies. It uses Azure's USD values when available, preserves the original billing values and marks approximate attribution.
- **See what is shared.** Discover backup resources across selected subscriptions or limit billing to named resource groups. In this example, **$0.84** is shared or unassigned. Repository account costs stay visible outside the regional comparison. The map answers a different question from the full billing total.
- **Track changes.** Save one forecast per UTC day, starting with the first observation. Compare **7, 30, 90 or 365 days** of predictions by policy or region. Export the filtered history as CSV or JSON. [How to read Cost Atlas](docs/releases/v1.6.0.md#cost-atlas)

### From a missed point to a recovery

**Azure Lens** has six views with previews and a per-browser default. Start with **Overview**, inspect individual sessions and retained points in **Object Atlas**, check protection periods in **SLA Radar**, and find stale or restricted points in **Recovery Readiness**. Use **Worker Insights** to check wait times and regional capacity, or make **Cost Atlas** your landing page.

![VM-001 on 6 December in Object Atlas. One of the 25 sessions failed and 24 succeeded.](docs/releases/images/v1.6.0/object-atlas.png)

On 6 December, one of VM-001's 25 sessions failed. Open that day for the individual records or switch to retained points to check what you can recover. **Ctrl/Cmd+K** also takes you directly from an Azure protected object to its recovery points.

- In **Jobs & Policies**, create classic or SLA-based VM policies, preview cost and manage reusable SLAs, storage profiles and the network policy. Open a run to inspect workload results and logs.
- **Protected Data** shows each object's full retained history, snapshot and backup counts, archive points and retained backup size. Browse VM files, save a recovery cart as a ZIP or review a restore back to the VM.
- **Recovery Center** brings together 15 restore and retrieval session types. Compare VM placement, public and private IPs and observed power state with the requested startup setting. An optional Azure reader supplies current VM checks.
- **Kiosk Builder** adds Azure license usage, protected objects, protection types and policy outcomes for shared displays.

[Explore all six lenses, policy wizards, recovery workflows and upgrade steps](docs/releases/v1.6.0.md)

## Highlights from v1.5.0

### Workload Atlas and Job Atlas

**Which workloads had a rough week?** Open Workload Atlas, choose **Workload sessions**, and select **Warning** and **Failed** in Filters. Each matching workload keeps its full 7- or 30-day history, so you can see when the trouble began and whether the next run recovered. Switch to **Restore points** to see which days still have a point available for recovery.

![Workload Atlas in light mode with a 30-day calendar and three backup sessions for NGINX-002 on November 20](docs/releases/images/v1.5.0/workload-atlas.webp)

In this example, NGINX-002 ran three times on November 20. Hovering over that day reveals the time, job and reported size for each session. Select the cell for the full records, or follow the workload into Protected Data. A question mark flags days where the source supplied too little evidence to draw a conclusion.

**Which job run needs attention?** Job Atlas puts each job on its own row. Select a day with several runs and open the exact session in Jobs & Policies. Export the filtered report to CSV for a handover or JSON for analysis. A VBR-scoped MCP client can use the same evidence to answer questions such as *“Which workloads had failed sessions this week, and which jobs ran them?”*

![Job Atlas in light mode showing job outcomes by day](docs/releases/images/v1.5.0/job-atlas.webp)

Open the **Lens** menu to preview either Atlas and choose a default. Snapshot times identify observations from your VBR connection. Illustrative previews carry a **Sample data** label. With a saved VBR connection, the server warms both Workload sessions windows in the background at the interval you set in **Settings → Data cache**.

### Proxmox VE from registration to the first backup

Register a cluster from **Inventory**, verify its SSH host key and review the discovered nodes. In **Proxies & workers**, choose the host, storage and network for a worker and follow its native Veeam test. In **Jobs & Policies**, protect selected VMs or a whole host or cluster, choose a repository and schedule, and reuse retention settings with a **Universal Hypervisor API** profile.

![Proxmox VE worker in the shared proxy inventory in light mode](docs/releases/images/v1.5.0/proxmox-workers.webp)

The release also fixes Microsoft 365 repository capacity reporting and overdue-workload counts. [See the full release notes](docs/releases/v1.5.0.md)

## Protection Pulse and MCP from v1.4.0

- **Protection Pulse** combines datacenter, Microsoft 365 and configured IaaS workloads. Use the daily outcomes calendar, identify missed recovery points, check which workloads have a restore point by a chosen date and follow restores to the source session.
- **Open Backup UI MCP** lets Claude Desktop, Codex and other MCP clients read the sources you select. For Claude Desktop, open **Settings → MCP**, create a client token and choose **Install for Claude Desktop**. The community extension is unsigned. [Download the bundled extension](public/mcp/open-backup-ui.mcpb) · [Installation and first query](docs/deployment.md#connect-claude-desktop-to-a-local-or-private-instance)
- **Deployment insights** compares scheduled jobs with their actual runs and helps you investigate proxy contention, transport, processing speed and workload-specific bottlenecks.
- **VBR operations** gains a platform inventory catalog, Cloud Policies, Security & Compliance with inline remediation for supported checks, and the option to use a role-scoped VBR application registration.
- **Kiosk Builder** is available under Protection Pulse when VBR or Microsoft 365 is configured. Publish a read-only board with Microsoft 365 license, protected-object and job-status widgets alongside your VBR metrics.

![Protection Pulse showing protected workloads and daily session outcomes with fictional data](docs/releases/images/v1.4.0/protection-pulse.webp)

## Microsoft 365 Recovery Center from v1.3.0

- **Microsoft 365 Recovery Center** lets you browse Exchange, OneDrive, SharePoint and Teams at a selected restore point, review the recovery cart and track each restore.
- **Preview before restoring.** Read an Exchange message, open a PDF, inspect an image or view a text file directly in the backup. [Supported preview formats and limits](docs/releases/v1.3.0.md#what-you-can-preview)
- **See what happened.** The session timeline shows Veeam events, Open Backup UI activity records previews and downloads, and Restores gives you the item-level outcome for the destination.
- **VBR v13.2 readiness.** A server that confirms REST API revision `1.3-rev3` enables additional inventory searches and job editors. Earlier v13 API revisions retain their supported workflows.
- **Entra ID and Settings** add tenant inventory, a dedicated Settings area and notifications for new stable releases.

![Jorge’s OneDrive membership card PNG open in the Microsoft 365 backup preview](docs/releases/images/v1.3.0/file-preview.png)

## VBR Recovery Center from v1.2.0

- **Recovery Center:** start with **Entire workload**, **Files, folders and objects**, **Application items**, or **Disks and volumes**. The picker shows eligible workloads and methods for the connected VBR source, with workload search and type filters.
- **A restore-point calendar:** select a workload on the left and inspect its calendar and restore times on the right. The latest eligible point is selected automatically; month/year navigation and **Load more** make older recovery history accessible.
- **VM recovery, individually or together:** Instant VM Recovery and entire-VM restore, with original or customized placement, per-VM restore points and names, and recovery groups for up to 32 VMs. Availability follows VBR's reported capabilities.
- **Files in the session:** browse Windows/Linux guest files in a folder tree, search, collect items, download ZIP archives, and restore with **Keep both copies** or **Overwrite**. The inline cart returns to browsing after submission and keeps progress in one expandable task strip.
- **Application recovery:** embedded Active Directory and SQL Server explorers with selection-scoped actions. Recover or export directory objects; browse SQL instances and databases, restore or instantly recover databases, export, publish, and configure a SQL staging server.
- **More workload families:** NAS/file-share and object-storage recovery from a selected restore point, destination browsing for Copy to, and tracked file operations; physical-computer guest files and supported disk tools. Windows volume restore uses a connected recovery appliance.
- **Recovery maps and migration:** follow the source backup, VM, storage, reported proxies and production destination. Configure migration from the Instant Recovery map; animated read/write paths and processing-rate charts show the work as it happens. Collected rate history remains available for 12 hours after a session finishes.
- **Sessions and recovery activity:** investigate backup and restore runs in Sessions, or focus on recoveries in Recovery Center with Pending, Ready for action and other quick filters. Return links preserve where you started, and cleanup actions stay with the session while applicable.
- **Faster repeated selection:** shared, scoped restore-point caching, local workload search, automatic refresh at the configured cache interval while Recovery Center is open, manual Refresh, and older restore points loaded in batches of 200 per backup copy.
- **A refreshed identity:** the new OB restore-and-check icon, Glass Ocean as the default for new preferences, theme-aware controls, 200 rotating loading captions, and connection status with the release version in the footer.

The [release notes](docs/releases/v1.2.0.md) explain the workflows and their boundaries. Several Explorer and unstructured-data workflows use VBR's private Web APIs; server version, credentials, permissions, and the selected restore point determine which actions are available. This is not complete parity with every native Veeam console.

![Recovery Center in Glass Ocean, with recovery status filters and workload activity](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.2.0/01-recovery-center.webp)

*Recovery Center brings recovery activity and the next action together. [See eight English, Glass Ocean screenshots](docs/releases/v1.2.0-gallery.md), including the goal picker, restore-point calendar, multi-VM selection, recovery maps and Sessions.*

![Instant Recovery after migration, with its source backup, VM, proxy, production destination and processing-rate history](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.2.0/08-migration-statistics.webp)

*An actual completed lab migration, with its reported proxy path and retained processing-rate history.*

## Also included from v1.0.1

- **Kiosk Builder** introduced editable dashboards with ten visual forms, configurable mappings, series, filters and columns.
- **A layout that makes room:** magnetic alignment, cascading repulsion, consistent padding, undo/redo and browser-local composition import/export.
- **Read-only monitoring screens** support optional passwords, configurable refresh and full-screen TV fitting. The current version supports guest sharing on a separate hostname using the console port, as well as a dedicated viewer listener. [Kiosk sharing](docs/labs.md#read-only-sharing)
- **Cached capacity evidence:** repository forecasts, runway, footprint, retention and hygiene widgets, plus a populated forecast miniature in the Lens selector.
- **AI summaries and PDF reports:** clearer provider setup and errors, a panel that follows Branding, and local export of completed analyses with linked contents and embedded multilingual fonts.

![Kiosk Builder shared TV view](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.0.1/08-kiosk-tv.webp)

*A ten-widget monitoring screen in Glass Aurora. [Explore all 15 release images](docs/releases/v1.0.1-gallery.md), the [Kiosk Builder guide](docs/labs.md), and [AI PDF export](docs/ai-summary-pdf.md).*

## The v1.0 Operations foundation

- **Protection Lens:** Overview, Job Operations, Capacity Watch, and Capacity Forecast, with a compact view selector and a browser-specific default.
- **Capacity planning:** cached backup-file projections, measured repository trends, retention and immutability investigation, and backup-hygiene review, with background refresh at the interval set in **Settings > Data cache** (60 minutes by default).
- **Job builder and Policy Profiles** introduced reusable retention, guest-processing and scheduling settings for VMware and Hyper-V.
- **Investigation workflows:** workload errors, session/task logs, supported retry chains, recovery evidence, and connected repository details.
- **One Operations experience:** refreshed VBR, Microsoft 365, Veeam ONE, and administration views with consistent grids, expandable filters, date sorting, and breadcrumbs.
- **Faster navigation:** global search with previews, preserved HexMaps, and a phone-friendly main menu.
- **Make it yours:** Operations plus Glass Ocean, Glass Forest, and Glass Aurora themes; fonts, colors, and live appearance previews.
- **Work in your language:** 11 bundled languages, browser-language detection, and localized widgets, statuses, filters, and investigation details across the migrated workspaces.
- **A clearer first connection:** a screenshot showcase introduces the console before you connect a data source; Settings brings language preferences and optional managed HTTPS into one place.

Browse the [visual guide](docs/releases/v1.0.0-gallery.md) for 43 application screenshots, including the Glass themes, Spanish interface, and connection-page showcase. The [full release notes](docs/releases/v1.0.0.md) describe the changes and deployment considerations.

![Protection Lens overview](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.0.0/01-protection-lens.webp)

*Protection Lens brings health, investigation priorities, and capacity into one view.*

## Explore the console

### Veeam Backup & Replication

| Workspace | What you can do |
| --- | --- |
| **Protection Lens** | Review estate health, investigate the current job queue, identify capacity pressure, and choose a default Lens. |
| **Deployment insights** | Compare planned and actual run windows. Inspect bottlenecks, observed VMware transport and proxy use. Model capacity changes for a selected VMware job. |
| **Workload Atlas and Job Atlas** | Review 7 or 30 UTC days of retained restore points, workload sessions or job runs. Filter by name, job, type or session outcome. Hide rows whose days are all empty, unknown or Other. Combine both row exclusions to see workloads or jobs with a warning, failure or running session. Open a day for details, export CSV or JSON, or read the same evidence through VBR-scoped MCP tools. |
| **Capacity Forecast** | Compare retained-file history and projections; explore growth/retention scenarios; review immutability and backup hygiene. Planning data uses the configured cache interval. A separate collector records physical capacity every 15 minutes. |
| **Jobs & Policies** | Search and filter jobs; sort last/next runs; inspect workloads, sessions, logs, and supported retry chains; retain start, stop, retry, enable, and disable actions. |
| **Job builder** | Create VMware vSphere, Hyper-V and Proxmox VE backup jobs using source-specific workload, storage and policy choices. The menu also includes supported backup-copy and Entra ID workflows. |
| **Policy Profiles** | Save, duplicate, revise, import and export profiles for the selected VBR source. Universal Hypervisor API retention profiles store days and weekly, monthly and yearly GFS retention for Proxmox VE, Red Hat OpenStack and Virtuozzo jobs. Applying a profile copies its settings into the job form. |
| **Protected Data** | Switch between coverage inventory and HexMap; inspect restore-point counts, sizes, recovery age, and RPO indicators. Start recovery from an exact calendar/table point and continue in Recovery Center. |
| **Recovery Center** | Choose a recovery goal, select eligible workloads and restore points, launch individual or grouped VM recovery, and follow recovery-only activity. Work inside mounted file, AD and SQL explorers, with session-level cleanup controls. |
| **Sessions** | Follow backup and restore runs, filter by state/type/platform, and inspect logs, workloads and related sessions. Restore detail links retain the section you entered from. |
| **Protection Topology** | Explore confirmed workload → job → repository paths in map/list views; investigate a workload's restore points across repository lanes. |
| **Ransomware Detection** | Review native suspicious-activity events, affected workloads, detection settings, and the separate backup data-reduction indicators. |
| **Security & Compliance** | Filter best-practice findings by fix method, review supported setting changes inline, and open manual guidance. |
| **Cloud Policies** | Inspect schedule-based policies and SLA results by protection tier across connected cloud appliances. |
| **Backup Infrastructure** | Inspect repository capacity, consumption, scale-out grouping and immutability; proxy transport/task settings; managed-server roles and component updates. |
| **Inventory** | Browse protected workloads and recent backup activity by platform. Configure VMware, Hyper-V, protection groups and unstructured data in a compact connection and review flow. On VBR 13.2, register a Proxmox VE cluster directly from its inventory tile. |

**Register a Proxmox VE cluster.** In **Inventory → Proxmox VE → Configure**, enter the HTTPS address of one cluster node (default port 8006) and select or add a password-backed SSH credential. For `root`, use a credential with sudo elevation turned off. If the host key check succeeds but discovery reports `sudo: command not found`, check the elevation setting on the selected credential. For a non-root account, grant Veeam's required sudo permissions on the entry node and the Proxmox Administrator role at `/`. [Veeam cluster registration requirements](https://www.veeam.com/kb4936)

Verify the SSH host key, then discover the cluster. Review each node's certificate and keep automatic snapshot storage or choose storage per node. If VBR flags a node as unavailable or reports an experimental version, review the affected nodes before choosing whether to submit the whole cluster. **Register cluster** returns a VBR session ID. VBR deploys the Veeam PVE service on the nodes and needs TCP 18545 to reach it. This workflow requires the Proxmox VE plug-in and a saved VBR username/password connection with registration permissions.

**Create a Proxmox VE backup job.** With a registered Proxmox source and a saved VBR web-console account, open **Jobs & policies → Create a job → Backup → Virtual machine → Proxmox VE**. Select individual VMs or the entire host or cluster to include VMs added later. Choose a repository, set retention and review the schedule. The wizard starts with manual runs. To reuse retention across jobs on the same VBR server, save a **Universal Hypervisor API retention** profile with the number of days and any weekly, monthly or yearly full backups to keep.

**Deploy a Proxmox VE worker.** Open **Backup Infrastructure → Proxies & workers** and select **Add worker** in the inventory toolbar. Choose the registered host, storage and task limit, then select the network bridge and DHCP or static IPv4 settings. Review the placement and choose **Create and test worker**. The wizard follows the test session returned by VBR. To test an existing worker, open the three-dot menu **(…)** on its inventory row and select **Test worker**. [Veeam Proxmox worker guide](https://helpcenter.veeam.com/docs/vbr/userguide/pve_workers.html)

**Run a Proxmox VE job.** Choose **Start** in the job's actions menu. Open **Investigate job** to see the outcome and the log for each VM. If the start response is unconfirmed, check the session history before starting again. If a run reports `No available worker was found`, open **Proxies & workers**, verify the worker placement and check its test result before rerunning the job.

If the worker test reports a failure uploading the image to disabled storage `local`, check the Proxmox storage used for the installation image and cloud-init snippets. The worker wizard selects storage for the VM disks. Veeam documents the ISO and Snippets requirements and how to configure a different staging datastore. [Veeam KB4906](https://www.veeam.com/kb4906)

**Reading an Atlas cell.** Each column is one UTC day. In **Restore points**, a count is the number of points VBR still retains for that workload. An empty day can follow retention expiry or a day without a scheduled run. In **Workload sessions**, the cell uses the individual object's task result. In **Job Atlas**, it uses the job run result. When several runs share a day, the cell shows the most severe result. Hover for a preview or select the cell to see every observed record. A question mark means VBR supplied insufficient evidence to determine whether there were any records.

### Veeam Backup for Microsoft Azure

Use the appliance independently. Search **Protected Data** across Azure VMs, Azure SQL databases, file shares, Cosmos DB, PostgreSQL Flexible Server and virtual networks. Recovery methods depend on the selected point. The two policy creation wizards target Azure VMs.

- [Create a classic or SLA-based policy](docs/releases/v1.6.0.md#jobs--policies) and reuse storage profiles and service levels.
- [Restore to a new location or recover files](docs/releases/v1.6.0.md#restore-from-a-point) and inspect the session in [Recovery Center](docs/releases/v1.6.0.md#recovery-center).
- [Configure Azure access](docs/releases/v1.6.0.md#read-only-azure-access) for billing and VM checks. The appliance supplies forecasts, retained points and sessions independently.

### Microsoft 365 backup

The dashboard combines job health, session history, backup evidence, and repository capacity. Dedicated Operations views cover:

- **Backup Jobs:** schedules, sessions, per-workload errors, and existing job actions.
- **Protected Objects:** users, groups, sites and teams, with a named HexMap, restore points, reported sizes, review filters and entry to Recovery Center.
- **Recovery Center:** point-in-time browsing, in-browser preview, an item-level cart, restore outcomes and an expandable session history.
- **Organizations:** job health, backup evidence, storage usage, and organization details.
- **Repositories:** disk/cache and object-storage measurements, retention, immutability settings, and job relationships.
- **Proxies:** availability, component updates, and concurrent-task configuration where reported.

### Veeam ONE and Recovery Orchestrator

- **Alarm Operations:** severity, age, affected objects, descriptions, knowledge-base guidance, history, exports, and reviewed resolution actions.
- **Report Operations:** searchable catalog and saved reports, API-driven parameters, execution status, complete paged result tables, summaries, and native charts.
- **Recovery Orchestrator:** search and inspect recovery plans and status.

The revamped Veeam ONE views use native CSS/SVG visuals. Some older application components still use Recharts.

### Search, appearance, and administration

Open global search with **Ctrl/Cmd+K** to find VBR and Microsoft 365 workloads, jobs and repositories, as well as protected objects on the connected Azure appliance. For Azure, try a VM name, resource group, subscription, region or ID. Scope results, inspect a preview, revisit recent items, and follow labelled approximate matches.

Shared grids use expandable filter groups in a left rail, **Clear all** next to **Filters**, column controls, and sorting where applicable. The phone menu opens above the page content.

**Settings** includes Licensing, Data Sources, Branding & Appearance, AI Integrations, MCP, Telemetry, Identity and Updates. Review usage and expiration, connections, permissions, local diagnostics and release notes. Appearance settings control the theme, fonts, colors, density and layout.

**Settings** includes language selection with automatic browser detection and bundled JSON translations, plus HTTPS certificate status and replacement for the optional managed HTTPS listener. English, Spanish, German, Russian, French, Brazilian Portuguese, Simplified Chinese, Japanese, Italian, Korean, and Hindi are included. See [translation coverage and contribution instructions](docs/i18n.md) and [HTTPS setup](docs/https.md).

Optional AI health summaries support OpenAI, Google Gemini, and Anthropic. Generating a summary sends selected environment context to the configured provider; normal monitoring does not require AI.

### Themes and languages

New browser preferences start with **Glass Ocean**. Choose the compact **Operations** appearance, **Glass Forest**, or **Glass Aurora** in Branding & Appearance; existing saved choices are preserved. Each preset supports light and dark modes, with adjustable accents, typography, density, and sidebar layout. Changes apply instantly, save in this browser, and have an example-data preview.

![Glass Ocean appearance preview](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.0.0/39-theme-ocean.webp)

*Explore the [Forest and Aurora previews](docs/releases/v1.0.0-gallery.md#40--glass-forest) in the visual guide.*

Language selection applies to navigation and shared controls, Protection Lens widgets, jobs and policies, capacity planning, topology, ransomware review, protected data, and Azure Lens, Azure policy creation and recovery, and the migrated VBR and Microsoft 365 investigation views. Dates and numbers in these views follow the selected locale. Translation catalogs are bundled with the app and require no external translation service.

![Protection Lens in Spanish](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.0.0/42-localization-spanish.webp)

*The Spanish interface includes application-authored status labels, counts, and guidance. Product names, resource names, paths, and vendor logs retain their original values. See the [coverage notes](docs/i18n.md#coverage) for the current scope and remaining legacy views.*

The **Connect** page introduces features through nine real application screenshots: Protection Lens, forecasting, HexMap, job creation, Microsoft 365, three Glass themes, and the Spanish interface. Captions are translated and slideshow controls let you choose what to explore. The images retain the language in which they were captured.

![Connection page with the feature showcase](https://raw.githubusercontent.com/jorgedlcruz/open-backup-ui/v1.2.0/docs/releases/images/v1.0.0/43-connect-showcase.webp)

## Get started

### Requirements

- Node.js 20 or later and npm.
- Network access **from the application server** to the supported platform APIs.
- Appropriate platform credentials and a persistent, writable `data/` directory.

```bash
git clone https://github.com/jorgedlcruz/open-backup-ui.git
cd open-backup-ui
npm ci
npm run dev
```

Open [http://localhost:3000/connect](http://localhost:3000/connect), add a data source, connect, and continue to the dashboard. Manage sources later in **Settings → Data Sources**. Azure can run independently. For VBR, this release supports one configured server.

Run `npm ci` after cloning or extracting the source on a new machine; dependencies are not included in the download. Ordinary `npm install` is also supported. Neither command needs `--legacy-peer-deps` or `--force`.

The release source ZIP includes the application, tests, documentation, release screenshots, and connection-page images. It excludes installed dependencies, generated builds, local credentials, and runtime `data/`. Configure your own connections after extracting it; keep your existing instance's `data/` and encryption key when upgrading.

To create the source package locally, run `npm run package:source`. It writes `artifacts/open-backup-ui-v1.6.0.zip` and a matching SHA-256 checksum file. Packaging uses only Node.js built-ins and can run before dependency installation.

The separate Linux standalone release includes the production build and runtime dependencies. Follow [standalone startup instructions](STANDALONE.md) to run it directly; use the source ZIP to install and build on Windows, macOS, or another architecture.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server with Turbopack |
| `npm run build` | Full production build, including Next.js lint/type checks |
| `npm start` | Production server; see the TLS behavior below |
| `npm run start:https` | Optional HTTPS listener with a persistent per-install certificate and live certificate replacement |
| `npm run package:source` | Complete source ZIP with documentation, screenshot assets, and SHA-256 checksum |
| `npm test` | Complete automated regression suite |
| `npm run typecheck` | Standalone TypeScript check |
| `npm run lint` | ESLint |
| `npm run version:files` | Synchronize source headers and the release file manifest with `package.json` |
| `npm run test:forecast` | Forecast, retention/storage investigation, and collector tests |
| `npm run test:job-builder` | Job/profile models, native API contract, and submission safeguards |

Additional `test:*` commands in `package.json` cover each platform and workspace.

## API coverage and evidence

| Platform | Current integration |
| --- | --- |
| **VBR** | Public `/api/v1` negotiates `1.3-rev0` through `1.3-rev3`. Additional inventory and job actions require a confirmed compatible revision. Explorer, recovery and unstructured-data workflows also use authenticated `/private-api/v1` Web API routes. See the [Recovery Center workflow guide](docs/recovery-center-workflows.md). |
| **Veeam Backup for Microsoft Azure** | Appliance REST API v10 for protection and recovery. VM file browsing and ZIP downloads also use the worker interface. Optional Azure Resource Manager and Cost Management reads provide VM details and charges. |
| **Microsoft 365 backup** | `/v8` resource routes; stored-source authentication currently uses `/v7/Token`. |
| **Veeam ONE** | `/api/v2.3` reporting and alarm routes. |
| **Recovery Orchestrator** | `/api/v7.21/Plans`. |
| **Kasten K10** | Placeholder; monitoring is not implemented. |

This is an implementation summary, not a certification matrix. Versions and permissions determine available fields and actions. Missing, stale, partial, and unsupported evidence is shown explicitly in the new Operations views.

Forecasts are advisory. Retained-file history is not historical disk usage, and file sizes are not necessarily physical allocation or reclaimable space. Physical trends need at least three daily readings spanning 48 hours. Recovery-point counts, successful jobs, and an absence of malware events do not establish recoverability or a secure environment.

## Deployment and data

With saved VBR credentials, Workload Atlas loads the 7-day and 30-day **Workload sessions** views when the server starts. Both refresh in the background at the interval in **Settings > Data cache**, even with the browser closed. During a refresh you can keep using the last completed report. Its timestamp shows when it was collected.

Use a persistent Node server or container for unattended capacity collection. Persist `data/` and the encryption key across upgrades. Profiles and capacity history are local to the application instance; this is not a distributed or multi-tenant service.

Capacity planning uses a server-memory cache scoped to the authenticated source and principal. Saved VBR connections refresh their planning evidence in the background, even with the browser closed. In **Settings > Data cache**, choose a refresh interval from 1 to 1,440 minutes. The default is 60 minutes. The page shows the snapshot time and refresh state; **Refresh** requests current evidence immediately. Transient refresh failures retain the previous snapshot with a visible warning. The cache rebuilds after a server restart. Browser-only sessions can use the cache while connected but cannot refresh unattended; `CAPACITY_COLLECTOR_ENABLED=false` disables both background planning refresh and physical-capacity collection.

Recovery Center has a separate catalog and restore-point cache. It reuses scoped evidence for responsive search and selection, refreshes while the page remains open, and supports a manual page Refresh. Older-point requests extend the cache in 200-point pages per backup copy. Recovery receipts, batch state and short-lived throughput history use local runtime storage; preserve `data/` when updating the application. An interrupted or unconfirmed request must be checked in the session before submitting another restore.

**Access and TLS:** the app can use saved platform credentials and perform management actions. Put shared instances behind an authenticated access layer. The existing `npm start` script disables outbound TLS certificate verification; review the [deployment guide](docs/deployment.md) before production use. A phone only needs access to this web app, not to the backup servers.

### VBR source authentication

In **Settings → Data Sources**, select your VBR connection and choose username and password or application credentials. With VBR 13.2 you can use a client ID and secret to open the usual dashboards within the application’s VBR role. A Backup Viewer can read the workloads and sessions VBR exposes. A recovery role can also use supported original-location VMware restores for its permitted VMs. Microsoft 365 and Veeam ONE keep their own connection settings.

### VBR application viewer

On the operator PC, **Connect → Open VBR application viewer** opens the separate viewer hostname on the same port. Enter a VBR 13.2 application client ID and secret. Open Backup UI uses the REST API client-credentials grant with the VBR server selected in **Settings → Data Sources**. Each installation supports one active VBR source. The viewer cannot select an alternative server, and changing the configured source ends access to the previous source.

The viewer lists jobs, sessions, protected workloads, backups and restore-point metadata within the application's VBR role. VBR checks each collection when opened. An inaccessible collection shows a permission message and the other collections remain available. Recovery execution and infrastructure administration live in the operator console. VBR application credentials identify this integration. They do not create a human VBR console session.

The local viewer hostname is `vbr-viewer.localhost`. For a shared viewer, set `VBR_APPLICATION_VIEWER_ORIGIN` to a dedicated HTTPS origin and expose only that hostname through your authenticated reverse proxy. Restrict the operator origin and the upstream listener to authorized operators at the network boundary. Give external viewers access only to the dedicated hostname. The viewer accepts its own expiring HTTP-only session cookie. It keeps the VBR API token in server memory until expiry or disconnect and discards the submitted client secret after the exchange.

[Deployment, remote access, environment variables, and data handling](docs/deployment.md) · [Container instructions](CONTAINER.md)

## Architecture

```mermaid
flowchart LR
    Browser[Browser: Operations, search, maps, job builder]
    App[Next.js: pages, API routes, server actions]
    Platforms[VBR / Microsoft 365 / Veeam Backup for Azure / Veeam ONE / VRO]
    Azure[Optional Azure resource and cost APIs]
    Stores[Configuration, profiles, capacity, forecasts and recovery summaries]
    AI[Optional AI provider]
    Browser --> App
    App --> Platforms
    App --> Azure
    App --> Stores
    App -->|Requested summary| AI
```

Built with Next.js 15, React 19, TypeScript, Tailwind CSS 4, Radix/shadcn controls, TanStack Table, React Flow/ELK, and native CSS/SVG Operations visuals.

- `app/`: platform pages, authenticated-source API readers, and actions.
- `components/`: shared Operations controls and domain workspaces.
- `lib/`: API adapters, evidence models, forecasting, search, profiles, and local stores.
- `tests/`: model, loading, API-contract, isolation, and regression checks.
- `data/`: ignored runtime configuration, encrypted secrets, profiles, and capacity observations.
- `docs/`: release notes, screenshots guide, deployment, and implementation details.

## Current boundaries

- Azure VM file browsing requires worker DNS and HTTPS reachability from the application server. Billing comparisons depend on posted charges and complete forecast days. [Azure integration details](docs/releases/v1.6.0.md)
- Analytics → Dashboards, Analytics → Threat Center, and Kasten remain placeholders. The VBR Ransomware Detection workspace is implemented.
- The Create a job menu shows which workflows are available for the connected source. Applying a VMware, Hyper-V or Universal Hypervisor API profile copies the supported settings into the job you are creating.
- API coverage and mutation support vary by platform and job type. A successful connection does not validate every operation.
- Mass recovery is limited to VM Instant Recovery and entire-VM restore; it is not a cross-workload recovery orchestrator. Selected points must share a supported method.
- Recovery uses both public and private VBR APIs. Private Web API compatibility can change between VBR releases; see the [validation scope](docs/releases/v1.2.0-validation.md). AD comparison against production and an embedded VMware console are not included.
- Some legacy Veeam ONE client paths still contain explicit demo/report fixtures; confirm data provenance for the workflow you use.
- Polling and collection intervals vary. The application is not a real-time event stream or a substitute for a restore test.

## Documentation and community

- [v1.6.0 release notes and screenshots](docs/releases/v1.6.0.md) and [pull request description](docs/releases/v1.6.0-pull-request.md)
- [v1.5.0 release notes and screenshots](docs/releases/v1.5.0.md) and [pull request description](docs/releases/v1.5.0-pull-request.md)
- [v1.4.0 release notes](docs/releases/v1.4.0.md) and [MCP setup for Claude Desktop and Codex](docs/deployment.md#connect-an-mcp-client)
- [v1.3.0 release notes and preview guide](docs/releases/v1.3.0.md)
- [v1.2.0 release notes](docs/releases/v1.2.0.md), [PR description](docs/releases/v1.2.0-pull-request.md), and [validation/publication checklist](docs/releases/v1.2.0-validation.md)
- [v1.0.1 release notes](docs/releases/v1.0.1.md), [visual guide](docs/releases/v1.0.1-gallery.md), and [validation scope](docs/releases/v1.0.1-validation.md)
- [Kiosk Builder and sharing](docs/labs.md) and [AI summary PDF export](docs/ai-summary-pdf.md)
- [v1.0 release notes](docs/releases/v1.0.0.md) and [screenshot checklist](docs/releases/v1.0.0-screenshots.md)
- [Protection Lens operator guide and metric definitions](docs/operations-revamp.md)
- [Protection Topology](docs/protection-topology.md)
- [Deployment](docs/deployment.md), [containers](CONTAINER.md), and [troubleshooting](TROUBLESHOOTING.md)
- [Contributing](CONTRIBUTING.md), [Developer Certificate of Origin](DCO.md), and [license](LICENSE)

Originally developed for the [Veeam Community Hackathon 2025](https://github.com/VeeamCommunity/veeamcommunity-2025-Team-1/). Issues and contributions are welcome; support is best-effort community support, not Veeam Support.
