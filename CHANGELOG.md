# Changelog

## 1.6.0 (unreleased)

- Added Veeam Backup for Microsoft Azure as a standalone data source with six Azure Lens previews and an independent default view.
- Added Cost Atlas with a workload map, object estimates, retention reviews, daily forecast history and CSV/JSON exports. Optional Azure access matches actual month-to-date charges to forecasts for comparable days by region and policy.
- Added read-only Azure access setup with Cloud Shell commands, subscription and resource group controls, and time-stamped VM power and IP checks.
- Added Object Atlas, SLA Radar, Recovery Readiness and Worker Insights for per-object results, rated schedules, usable points and regional capacity.
- Added classic and SLA-based VM policy creation, cost review, storage profiles, SLA templates, virtual network policy updates, run history and workload logs.
- Added Azure protected objects to global search. Open a result to inspect its retained points and recovery methods.
- Added Protected Data and Recovery Center with reviewed VM placement, file browsing, recovery carts, ZIP downloads, original-location restores and saved recovery summaries.
- Added four Azure sources to Kiosk Builder. Expanded translations across 11 languages and applied theme colors to Azure maps and charts.
- Removed the Documentation group from the sidebar and retired the v1.5 radio and its audio file.

[Release notes and screenshots](docs/releases/v1.6.0.md)

## 1.5.0

- Added **Workload Atlas** for retained restore points and individual workload sessions, and **Job Atlas** for job runs. Inspect 7 or 30 UTC days, filter for workloads with warnings or failures, and follow a cell to its restore point or exact session.
- Added CSV and JSON exports across all matching Atlas pages and two read-only MCP tools for the daily grid and its underlying evidence. With saved VBR credentials, both workload-session windows warm at startup and refresh on the configured Data cache interval.
- Restored visual previews in the Lens picker. Atlas cards show daily results and Deployment insights shows bottlenecks. Snapshot times and sample-data labels identify the source of each preview.
- Added native Proxmox VE cluster registration, backup job creation and worker deployment and testing. Workers appear once in the proxy inventory with a row action to test them. Proxmox job starts use the supported VBR API revision.
- Added Universal Hypervisor API retention profiles for Proxmox VE, Red Hat OpenStack and Virtuozzo jobs. VMware, Hyper-V, protection-group and unstructured-data registration now use compact inventory wizards.
- Fixed Microsoft 365 repository capacity reads and aligned the overdue recovery-point count with the workloads shown in Pulse and MCP.
- Added an optional *cs_italy* radio to the top bar.

[Release notes and light-theme screenshots](docs/releases/v1.5.0.md)

## 1.4.0

- Added **Protection Pulse** across VBR and Microsoft 365. Drill into protected workloads and IaaS resource types, review daily job or object outcomes against a configurable target, and open the records behind each count.
- Added **Missed recovery points**, a recovery-date lookup, and recovery evidence covering VBR restores, SureBackup VM passes and Microsoft 365 restore sessions and named restored items. Previews and downloads have separate activity views.
- Added a read-only **MCP server** with expiring, source-scoped client tokens, revocation, a Claude Desktop extension and Streamable HTTP support for clients including Codex.
- Moved **Kiosk Builder** into Protection Pulse and added Microsoft 365 license, protected-object and job-status widgets. Read-only boards can use a separate guest hostname on the console port.
- Added **Deployment insights** for schedule overlap, actual run duration, workload-specific bottlenecks, proxy and transport evidence, processing rates and VMware capacity scenarios. Protection Lens Overview now distinguishes the latest job result from session success and includes endpoint and cloud sessions on supported VBR revisions.
- Added a platform inventory catalog, inline VMware credential creation and certificate review, Active Directory inventory, schedule- and SLA-based Cloud Policies, and named cloud workload filters.
- Added **Security & Compliance** finding details and reviewed inline fixes for supported controls. **Settings → Applications** manages VBR app registrations. The VBR source accepts client credentials with role-aware visibility and scoped VMware recovery.
- Added configurable reporting cache freshness for Pulse, search and protected inventory, collapsible product navigation and optional in-app feedback.

[Full release notes](docs/releases/v1.4.0.md) · [Connect an MCP client](docs/deployment.md#connect-an-mcp-client)

## 1.3.0 — Black Friday edition · 27 November 2026

- Added Microsoft 365 Recovery Center for Exchange, OneDrive, SharePoint and Teams, with restore-point selection, a paginated backup explorer, search, a recovery cart and destination review.
- Added a contained mail reader with Outlook MSG download and inline previews for PDF, PNG, JPEG, GIF, WebP and common text files. Eligible originals remain downloadable.
- Added short session IDs, a compact Veeam timeline, an expandable history of successful web UI reads and a Restores tab with destination settings, per-item outcomes and unconfirmed request handling.
- Improved browsing with scoped page caching, background history loading, Exchange folders in the tree and 100-item pages. Browse startup can wait up to 30 minutes for an offline repository proxy. Protected Objects now labels HexMap entries by name.
- Added Microsoft Entra ID inventory and tenant registration. Added VBR v13.2 readiness for REST API revision `1.3-rev3`, with additional inventory search and job editors enabled when the server confirms that revision.
- Moved administration into dedicated Settings with a persistent sidebar entry, compatible deep links and connection-aware licensing. The sidebar shows configured products. Update notifications link to stable GitHub release highlights and the full notes.
- Improved managed HTTPS startup readiness and port checks.

[Full release notes, format list and screenshots](docs/releases/v1.3.0.md)

## 1.2.0 (release candidate)

- **Recovery Center:** goal-first recovery for machines, files and objects, application items, and disks/volumes; eligible-workload search and type filters; a recovery-only activity grid with pending, running, ready-for-action, attention and completed views.
- **Restore-point selection:** a right-hand calendar with month/year selection, per-day restore times, automatic latest eligible point selection, exact-point entry from Protected Data, and older history loaded in batches of 200 per backup copy.
- **VM recovery:** Instant VM Recovery and entire-VM restore with original/custom placement and explicit settings review. Mass recovery supports up to 32 VMs, separate points and names, common-method checks, preflight validation and durable per-VM results. Batch validation now resolves exact VM identities through backup-scoped object lists instead of a standalone lookup that returned 404 on valid selections.
- **Guest files:** Windows/Linux folder trees, search, scoped carts, ZIP downloads, original-machine Keep/Overwrite with native validation and authentication, and correct Linux helper/original-host selection. The cart and review are inline; accepted operations return to browsing with one task-progress strip.
- **Active Directory:** automatic Explorer handoff, a directory tree, distinct object-type icons, attribute inspection, search, selection-scoped Restore/Export and a searchable recovery cart. The unsupported direct production-comparison experiment is removed.
- **SQL Server:** embedded server/instance/database browsing; latest and point-in-time recovery options, alternate targets, instant recovery, export and publishing, mounted-operation controls, and SQL staging-server settings. Actions stay above the database grid.
- **NAS and object storage:** file/object trees, search, recovery carts, restore/copy workflows and destination browsing at a selected restore point. Copy operations use the correct restore-point mode and report asynchronous task progress without ending the browse session. Other whole-workload/instant/rollback options appear where the source supports them; per-item version history and all-time browsing are not included.
- **Physical computers and disks:** eligible agent workloads join the common picker, with guest-file restore, supported disk tools and recovery media/token workflows. Windows volume recovery requires a connected, verified Windows recovery appliance. Disk-method availability follows VBR's capabilities; First Class Disk recovery is a specific vSphere method.
- **Sessions and recovery maps:** global backup/restore activity with shared filters and origin-aware navigation. VM restore/migration maps display source and destination placement, reported proxies, moving transfer paths, progress and rate history retained for 12 hours after completion. Stop/Unmount/Stop publishing remain session-level actions; publication cleanup remains available after successful migration when VBR still reports a published VM.
- **Caching and handoff reliability:** shared, source/principal-scoped recovery evidence, local workload search, background refresh while Recovery Center is open, explicit manual refresh and retained older pages. Explorer/batch/migration receipts distinguish pending, accepted, failed and unknown outcomes to reduce duplicate submissions.
- **Appearance and release identity:** new OB restore/check SVG, original sidebar text, light/dark contrast, default Glass Ocean for new preferences, branded input surfaces, 200 rotating loading captions with a continuous spinner, connection health/version footer, and v1.2.0 source headers plus a tracked-file manifest.
- **Localization:** recovery controls, status labels, guidance and known diagnostics extend the existing eleven language catalogs.
- **Final QA fixes:** slow individual restore starts keep a durable acknowledgement across navigation/reload; completed SQL operations retain their permanent-session result; native attempt records protect starts, batch rows and migrations against duplicate dispatch after stale-lock races. The standalone archive now includes the kiosk viewer's launcher dependencies.

[Full release notes](docs/releases/v1.2.0.md) · [PR description](docs/releases/v1.2.0-pull-request.md) · [Validation and publication checklist](docs/releases/v1.2.0-validation.md)

## 1.0.1

- **AI summary PDF export:** download the completed analysis as an A4 or US Letter report with an editorial cover, linked contents, numbered sections, confidence labels, highlighted recommendations, repeating table headers and page numbers. Optional analysis notes, localized labels and embedded Noto fonts preserve all summary tabs and multilingual resource names. Export runs locally in the browser without another provider request; incomplete or failed analyses cannot be exported.
- **AI provider errors:** health summaries preserve provider failures before and during streaming, including Gemini HTTP 402 credit errors. The panel shows the provider, status and sanitized diagnostic with relevant settings/billing links; incomplete and empty responses no longer appear to be successful analyses.
- **AI configuration saves:** same-origin validation uses the requested application host, so local IPs, LAN URLs and HTTPS proxy URLs work when the server listens on all interfaces. Save/check feedback appears beside its action, and stalled requests time out without discarding the draft.
- **AI health summary:** a compact panel follows Branding typography, colours, Glass surfaces and density. Explicit generation and refresh controls, accessible section tabs, collapsible results, and concise loading, empty and error states replace the fixed-height empty sidebar layout.
- **Kiosk Builder (Labs):** an opt-in canvas under Settings, with top-level navigation, draw-to-create widgets, magnetic alignment, cascading widget repulsion, enforced spacing, tidy/lock controls, zoom/pan, and keyboard-accessible layout controls. Growing or moving a widget pushes its neighbours aside and below at the canvas edge, with one-step undo.
- **Live evidence:** sixteen VBR data sources reuse the current APIs and forecast cache. Missing readings, partial collections, running retries, and backup-copy identity retain their existing semantics.
- **Personal exploration:** ten views with live previews, field search, compound filters, columns, measures, aggregation, category visibility, UTC time buckets, palettes, and density controls.
- **Names and series:** explicit categories, values, per-measure calculations, named KPI cards, job-based time series, editable series names/visibility, and full names with values in legends. Repository and history presets provide useful starting points; job names resolve by ID.
- **Reusable compositions:** browser-local, source-scoped layouts, undo/redo, duplication, validated JSON import/export, and configurable auto refresh from 30 seconds to 10 minutes. Exported files contain configuration rather than fetched backup records.
- **Readable object grids:** stable card heights, names, status, measures, latest timestamps, grouped objects or individual records, and identity-aware event counts.
- **Branding throughout:** Kiosk Builder follows the console’s typography, colours, density, corners and Glass transparency; legacy default palettes migrate automatically.
- **Read-only sharing:** publish a live kiosk with an unguessable link, optional password, viewer refresh controls, explicit updates and revocation. Public responses contain only projected display data. The standalone kiosk listener (`npm run start:kiosk`) exposes shared views on a separate port or hostname, blocks private routes and strips console credentials. The editor stays on its trusted interface; no console login is added.

- **Forecast Lens preview:** a compact repository chart reads only the selected source's existing forecast cache, with the repository name, collection time, current size and a supported 30-day projection. The sample remains stable within each cached snapshot, marks stale/partial evidence, and opens the same repository and forecast basis.
- **Kiosk monitoring catalog:** Capacity Forecast with repository, basis and 30/60/90-day selection; cached repository runway, backup footprint, retention and hygiene; live operations summary, proxies, managed servers and license health. Sixteen sources have configurable views and presets, including read-only sharing. Refresh retains dated readings while loading; cached sources show original collection time and stale status without triggering collections.
- **Shared kiosk TV mode:** full-screen presentation automatically tiles widgets to fill landscape, portrait and 4K screens with consistent padding; an optional saved-arrangement mode preserves the composition. Controls hide when idle, Escape exits, auto refresh starts at the viewer’s chosen interval, and embedded browsers retain a viewport-fitted fallback when native fullscreen is unavailable.
- **Consistent kiosk icons:** all sixteen data sources and ten view types use relevant Lucide icons with shared sizing and stroke weights. Source identities carry through the chooser, inspector, widget headers, object cards and shared TV views, using Branding colours.

[Full release notes](docs/releases/v1.0.1.md) · [Visual guide](docs/releases/v1.0.1-gallery.md) · [Kiosk Builder guide](docs/labs.md) · [AI PDF export](docs/ai-summary-pdf.md)

## 1.0.0 — release candidate

- **Clean installation:** normal `npm install` and `npm ci` work without peer-dependency bypasses. Unused React 18-only packages are removed, React/Next.js and compatible dependencies are updated, and CI checks the dependency tree.
- **Protection Lens:** Overview, Job Operations, Capacity Watch, and Capacity Forecast with a selectable default view.
- **Storage planning:** retention-aware file projections, collected capacity history, immutability investigation, and backup hygiene.
- **Planning cache:** source-scoped server-memory snapshots refresh every 30 minutes in the background for saved VBR connections. Manual Refresh bypasses the interval; transient failures keep the previous snapshot and its collection time visible.
- **Job creation:** a guided VMware/Hyper-V builder with native payload review and reusable Policy Profiles.
- **Investigation:** workload errors, session/task logs, supported retry chains, restore-point evidence, topology, and workload resilience.
- **Operations throughout:** refreshed VBR, Microsoft 365, Veeam ONE reports/alarms, and administration views.
- **Navigation and appearance:** search previews, expandable filter rails, sortable dates, compact controls, phone navigation, and three Glass themes.
- **Interface languages:** eleven bundled locales with browser detection, a saved preference, and localized date/number formatting in migrated views. VBR widgets, Policy Profile editors, creation flows, job/session investigations, repository and restore-point details, and Microsoft 365 investigations include their labels, counts, statuses, descriptions, and known application diagnostics.
- **Localized AI summaries:** health-summary requests use the selected interface language while keeping quoted provider and source diagnostics intact.
- **Connection showcase:** feature screenshots on `/connect` with localized captions, manual navigation, pause/play controls, and reduced-motion support.
- **Application settings:** a language/region panel and optional managed HTTPS with certificate inspection, validated PEM replacement, and live certificate reload. Existing reverse-proxy deployments remain supported.
- **Release documentation:** updated setup, localization coverage, HTTPS deployment guidance, PR copy, illustrated release notes, and a screenshot gallery with capture provenance.

[Full release notes](docs/releases/v1.0.0.md) · [Screenshot checklist](docs/releases/v1.0.0-screenshots.md)

Earlier releases are available in the [GitHub release history](https://github.com/jorgedlcruz/open-backup-ui/releases).
