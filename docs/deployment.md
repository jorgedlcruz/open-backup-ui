# Deployment and data handling

Open Backup UI is a community application with platform-management actions and access to saved backup-system credentials. Review its access model and transport configuration before sharing an instance.

## Production build

```bash
npm ci
npm run build
npm start
```

The source download excludes dependencies and build output. Install dependencies on each new machine with `npm ci`; ordinary `npm install` is also supported without peer-dependency bypasses. The build uses Next.js standalone output; [container instructions](../CONTAINER.md) describe the Docker image.

**Current TLS behavior:** `npm start` explicitly sets `NODE_TLS_REJECT_UNAUTHORIZED=0`, disabling certificate verification for outbound Node.js TLS requests. Setting that variable outside the script does not remove its override. Review the script and trust configuration before production use. The container starts `node server.js` directly, so it does not execute that script; some older platform adapters also have local-certificate handling that should be included in a deployment review.

**Incoming HTTPS:** `npm run start:https` starts an optional HTTPS listener in front of the production server. Its first startup creates a unique self-signed certificate; **Administration → Settings → HTTPS & certificates** can replace it with a matching PEM certificate/key and intermediate chain. The launcher does not disable outbound TLS verification. Certificate uploads require a server-configured administrator token and must pass through the managed HTTPS listener. Existing reverse-proxy deployments can continue managing their certificates outside the app. See [HTTPS setup and recovery](https.md).

Build-time fonts are downloaded through `next/font/google` and packaged with the application. Installation and a first build therefore need access to the package registry and font assets. The alarm geography also uses external geometry assets; account for these when planning offline use.

## Persistent storage and upgrades

Back up the runtime `data/` directory and the encryption key before replacing the application. Keep their permissions restricted to the runtime account.

| Storage | Contents |
| --- | --- |
| `data/sources.json` | Platform metadata and encrypted saved passwords |
| `data/settings.json` | AI configuration and encrypted provider key |
| `data/job-profiles.json` | Source-specific Policy Profiles and revisions |
| `data/capacity-history/` | Source-scoped repository observations |
| `data/capacity-collector/` | Collector status and scheduling/lease records |
| `data/tls/` | Private HTTPS certificate/key bundle for the optional managed listener; restrict access to the runtime account |

These stores belong to the application instance, not individual users. Encryption at rest does not provide application authorization or tenant isolation.

The application uses `ENCRYPTION_KEY` when configured; otherwise it reads or creates `.open-backup-ui-key` in the runtime user's home directory. Preserve the same key when moving or recreating the instance. Passwords and AI keys use AES-256-CBC. The current implementation has a legacy default-key fallback if key creation fails; correct that failure before storing credentials.

Local `.env*` files, runtime data, and assistant attachments are excluded from Git and container build contexts. `.env.example` contains placeholders only. Do not include credentials or customer information in published screenshots or logs.

## Capacity collection

The read-only collector starts with the Node server and attempts repository-capacity collection every 15 minutes for VBR sources with saved credentials, including a configured environment source. It does not require an open browser. Suspended/serverless processes cannot provide unattended collection.

Capacity Forecast also caches its full planning evidence in server memory, separately for each authenticated source and principal. A background worker refreshes repository details, workload files, job policies, retention evidence and hygiene findings for saved VBR sources. It checks every minute and starts a collection when the reporting cache interval expires. Set that interval in **Settings > Data cache** (60 minutes by default). Opening the page reads the cached snapshot; **Refresh** requests an immediate refresh. Existing data stays visible during background work, and transient failures retain the previous snapshot with its original collection time and a visible failure state. The cache rebuilds after a server restart and is not shared between app processes. Browser-only sessions cannot refresh unattended.

- Use one persistent app instance with writable, persistent `data/` storage. The JSON/lease store is not a distributed scheduler.
- Set `CAPACITY_COLLECTOR_ENABLED=false` and restart to disable both background planning refresh and physical-capacity collection. Manual planning refresh remains available.
- Observations are bounded to 90 days and 20,000 readings per source. Tokens and passwords are not stored in capacity history.
- Physical forecasting needs three daily readings spanning at least 48 hours. Capacity resize, stale history, unsupported storage, and partial readings affect the available forecast.
- Planning cache reads do not create new physical-capacity observations from old evidence. Retained-file footprints, configured hold estimates, and stale/orphan candidates do not establish physical allocation, exact unlock times, or deletion eligibility.

See the [Protection Lens operator guide](operations-revamp.md#capacity-forecast-lens) for how to interpret the volume forecast, retention estimates and backup hygiene findings.

## Remote access

The browser calls the application, and the application server calls the configured Veeam systems. A phone does not need direct access to those systems. Open `/connect` in a new browser to load the saved sources and select/connect them.

The application does not provide a separate, complete login and authorization boundary for a shared deployment. Place it behind an authenticated reverse proxy or private access layer covering the **entire hostname, including `/api/*`**. Protect that access before publishing a tunnel. For Cloudflare, use a named tunnel and a self-hosted Access application with explicit allowed identities; do not remove authentication to work around sign-in problems.

The proxy must preserve the original `Host` and set `X-Forwarded-Proto` to the client protocol. Open the public address over HTTPS so secure session cookies work. Internal application calls use loopback and `PORT` (default `3000`). Set server-only `INTERNAL_APP_URL` to a trusted internal origin for custom container routing; never use the public tunnel URL for internal calls.

## Configuration

UI-based source management is the primary setup path. The interface currently permits one configured source per platform type. Legacy environment configuration is also supported:

```env
VEEAM_API_URL=https://your-vbr-server:9419
VEEAM_USERNAME=your-username
VEEAM_PASSWORD=your-password

VBM_API_URL=https://your-vb365-server:4443
VBM_USERNAME=your-username
VBM_PASSWORD=your-password

VEEAM_ONE_API_URL=https://your-veeam-one-server:1239
VEEAM_ONE_USERNAME=your-username
VEEAM_ONE_PASSWORD=your-password

VRO_API_URL=https://your-vro-server:9898
VRO_USERNAME=your-username
VRO_PASSWORD=your-password

CAPACITY_COLLECTOR_ENABLED=true
# INTERNAL_APP_URL=http://127.0.0.1:3000
```

Use an uncommitted `.env.local` for development. Source selection differs in older routes; avoid competing UI and environment sources for the same platform. `OPENAI_API_KEY` remains a fallback for the summary route; use **Administration → AI Integrations** for provider/model configuration.

## AI and telemetry

Generating an AI summary sends selected environment context, including names and event details, to the configured OpenAI, Google, or Anthropic provider. It is optional and user-triggered. Check its output against the source records.

PostHog initializes by default unless disabled in that browser. Automatic page views and session recording are disabled; configured interaction/error collection and browser-local sharing preferences are described in **Administration → Telemetry**. Preferences synchronize across tabs. Local diagnostics do not send test events or verify delivery. Next.js build telemetry is separate and can be disabled with `NEXT_TELEMETRY_DISABLED=1` during build.

The footer’s **Feedback** button sends the submitted message to the configured PostHog project when this browser allows usage sharing. In PostHog, filter events by `feedback_submitted` and read the `message` property. Each submission uses a fresh anonymous ID.

## Connect an MCP client

Open Backup UI exposes read-only Model Context Protocol (MCP) tools at `/api/mcp`. A client can use the same connection to review protected workloads in Veeam Backup & Replication (VBR) and Backup for Microsoft 365, then investigate an affected object in Veeam ONE. The tools return operational records and recovery-point metadata. Backup contents, restore commands and infrastructure changes are outside the tool catalog.

### Enable MCP and issue a token

1. In **Settings → Data Sources**, connect the sources you want to query and save their credentials. VBR accepts a saved user account or a saved application client ID and secret. A VBR application can return only the records its assigned role permits. Give the MCP client its own Open Backup UI token in step 4.
2. On the application host, open Open Backup UI at its loopback address, go to **Settings → MCP** and select **Enable MCP**. Check that **Client connection** shows **Enabled**. If the service is already enabled, select **Manage client tokens**.
3. Under **Client tokens**, enter a descriptive name such as `Claude Desktop – operations`. Choose its lifetime and select up to one source per platform. A single token can include VBR, Microsoft 365, Veeam ONE and Recovery Orchestrator. The default lifetime is 30 days. **Custom duration** accepts a whole number of minutes, hours or days from 1 minute to 365 days.
4. Select **Create client token**, then **Copy token**. The secret appears once. Paste it into the client's connection settings. For a client that speaks Streamable HTTP directly, copy the endpoint shown under **Client connection** and use an `Authorization: Bearer <client-token>` header.

![MCP Settings showing the server status, endpoint and source selection for an expiring client token](releases/images/v1.4.0/mcp-settings.png)

**Remote management.** At the configured HTTPS address, use the host-code form to unlock Settings. The same form is available when local authorization fails, for example when a Docker bridge separates the browser's and the app's loopback interfaces. Run `node scripts/mcp-authorize.cjs` in the running app's directory (inside the container for Docker), enter its 10-minute administration code and select **Unlock settings**. The code unlocks management in the browser. The separate client token created in step 4 goes into Claude or another MCP client. For private LAN clients, configure the HTTPS origin and certificate for your installation. [Remote HTTPS configuration](../STANDALONE.md#read-only-mcp-access)

**Token maintenance.** Open **Manage client tokens** to inspect the source selection, creation date and expiry. To rotate a token, create a replacement, save it in the client and confirm that a tool call succeeds. Select **Revoke token → Confirm revocation** on the old entry. Issue a new token for VBR after changing its source account or switching between user and application credentials. Development builds issued VBR grants before that distinction existed. Replace those tokens when upgrading to v1.4.0. **Lock settings** ends this browser's management session. **Disable MCP** revokes all client tokens. MCP settings and issued tokens survive app restarts when you preserve the runtime data directory.

**Optional console sign-in.** MCP can use a saved VBR application in the standard deployment. Enabling the separate `OPEN_BACKUP_UI_CONSOLE_AUTH=true` deployment option also requires an interactive console session for internal VBR, Microsoft 365 and ONE reads. In that mode, MCP tool discovery can succeed while requests for those platforms' data are denied.

### Connect Codex

Set the `OPEN_BACKUP_MCP_TOKEN` environment variable in the process that launches Codex. In PowerShell 7.1 or later, you can set it for the current terminal with a hidden prompt, then register the server using the URL from Settings. This example assumes the app is on the same computer and port 3000.

```powershell
$env:OPEN_BACKUP_MCP_TOKEN = Read-Host 'Open Backup UI client token' -MaskInput
codex mcp add open_backup_ui --url "http://127.0.0.1:3000/api/mcp" --bearer-token-env-var OPEN_BACKUP_MCP_TOKEN
codex mcp list
```

For file-based setup, select **Connect a client → Codex → Copy configuration** in Settings and add the entry to your Codex user configuration (`~/.codex/config.toml`). It looks like the example below. Supply the token through the same environment variable, start Codex from that environment and use `/mcp` to inspect the connection. [Codex MCP documentation](https://developers.openai.com/codex/mcp/)

```toml
[mcp_servers.open_backup_ui]
url = "http://127.0.0.1:3000/api/mcp"
bearer_token_env_var = "OPEN_BACKUP_MCP_TOKEN"
```

### Connect Claude Desktop to a local or private instance

Start with a running Open Backup UI instance with MCP enabled and a client token for the sources you want Claude to read. [Enable MCP and issue a token](#enable-mcp-and-issue-a-token)

1. Get `open-backup-ui.mcpb` from **Settings → MCP → Install for Claude Desktop** or download the v1.4.0 bundle directly from the project repository. The desktop bridge is included. [Download the v1.4.0 extension](https://github.com/jorgedlcruz/open-backup-ui/raw/refs/heads/downloads/claude-desktop-v1.4.0/public/mcp/open-backup-ui.mcpb)
2. In Claude Desktop, open **Settings → Desktop app → Extensions** (select **Manage** if shown). Drop the file there, or choose **Advanced settings → Install extension** and select the download. Claude may show an unverified-publisher warning because v1.4.0 is unsigned. Check the name **Open Backup UI**, version **1.4.0** and requested permissions, then select **Install** if you trust the download. [Claude Desktop extension installation](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)
3. In **Open Backup UI URL**, paste the app address or its full `/api/mcp` endpoint. For Claude on the app host, an example is `http://127.0.0.1:3000`. For Claude on another computer, use your configured LAN HTTPS address, such as `https://backup.example.com`. In **MCP client token**, paste the token from Open Backup UI, then select **Save**. The extension marks this field as sensitive for Claude's credential storage.
4. Check that the extension is **Enabled**. In a new chat, open **+ → Connectors**, select **Open Backup UI** if needed, and ask *“Use Open Backup UI to list the views available to my token.”* Claude should call `list_views` for a token with VBR, Microsoft 365 or ONE selected. For a Recovery Orchestrator-only token, ask it to list recovery plans. Under **Tool permissions**, you can choose when Claude asks before calling a tool. Claude and your organization's policies control those approvals.

To check the downloaded v1.4.0 file on Windows, run `Get-FileHash .\open-backup-ui.mcpb -Algorithm SHA256` in the download folder. Its SHA-256 is `dc55c67784a0b535d047d1883e9a48245841bdda9b0a009565f2af3f7a29527c`.

If the tools are missing, verify **Enabled** in both products and check the token's expiry and selected sources. If the extension cannot reach an HTTPS instance with a private CA, configure trust on the computer running Claude. The Node runtime accepts additional CA certificates through `NODE_EXTRA_CA_CERTS` set before Claude launches. A previous manual `open_backup_ui` bridge will appear as a separate connection. Once the new extension responds, you can disable that old entry.

For an endpoint already reachable from Anthropic over public HTTPS on port 443, Claude also supports a custom web connector. Enter the full MCP endpoint, select **API key**, paste the client token, and choose **Authorization: Bearer** under **Send as**. Claude adds the prefix. The desktop extension above connects from your own computer and works on a private network. [Claude remote connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

### Build a one-page protection briefing

With VBR, Microsoft 365 and Veeam ONE selected, `get_protection_overview` returns Pulse totals and freshness, `list_workloads` finds overdue objects and their protecting jobs, and `list_alarms` returns ONE alerts and affected entities. Use `list_views` to discover other datasets the token can read. Microsoft 365 provides job outcomes. Object-task history comes from VBR.

For a daily VBR review, ask *“Which of my production VMs have a day with no retained restore point in the last 30 days? Show unknown days separately. For each gap, show which workload sessions ran that day.”* The `inspect_protection` tool pages through restore points, object sessions or job runs. `get_inspection_evidence` drills into one row and UTC date with exact session links and sizes where VBR supplies them. Both tools use the inspection cache configured under **Settings → Data cache**.

> Use Open Backup UI to build a one-page dashboard for the last seven days across my selected VBR, Microsoft 365 and Veeam ONE sources. Show protected workloads by type, daily successes, warnings and failures, and three items to investigate first. For each item, name the affected job or workload and give the supporting session, alarm or recovery-point time. Show the last update for each source and label any missing or partial history.

For a quick follow-up, ask *“Which workloads are overdue, when was each last protected, and which job should I inspect?”* For a capacity review, ask *“For each repository, show its ID, latest observed usage and observation time. Which are already at or above 80%? For those below 80%, give a forecast only when enough samples exist.”* The client builds the briefing from the records its tools return. The time window, configured accounts and completeness of each source determine what it can report.

### Package and sign the Claude Desktop extension

Run `npm run package:mcpb` to build the unsigned release candidate under `artifacts/`. For a signed release, use the MCPB CLI with the publisher’s code-signing certificate, private key and any required intermediate certificates. Keep the key outside the repository. Verify the signed candidate with `mcpb verify`, then copy those exact bytes to `public/mcp/open-backup-ui.mcpb` before building the application. Settings serves that file with the download button. Anthropic separately reviews extensions submitted to its directory. [MCPB signing workflow](https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md#production-workflow) · [Desktop extension submission](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)

## Release validation

```bash
npm ci
npm test
npm run typecheck
npm run build
```

Validate in a separate checkout or directory when a development server is running; development and production builds share `.next/`. A successful build and automated suite do not certify every API action against every supported platform version.
