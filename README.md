# Open Backup UI for Claude Desktop · v1.4.0

Ask Claude about backup coverage, job results and alarms using the read-only data sources you select in Open Backup UI.

**[Download the Claude Desktop extension](https://github.com/jorgedlcruz/open-backup-ui/raw/refs/heads/downloads/claude-desktop-v1.4.0/public/mcp/open-backup-ui.mcpb)** · [SHA-256 checksum](public/mcp/open-backup-ui.mcpb.sha256) · [Bridge source](public/mcp/open-backup-ui-bridge.cjs)

## Install and connect

1. Start with a running Open Backup UI instance that has **Settings → MCP**, such as v1.4.0. On the app host, open its loopback address, choose **Enable MCP**, then create a named client token. Pick an expiry and select the sources Claude can read. Copy the token when it appears.
2. Download the `.mcpb` above, or use **Install for Claude Desktop** in MCP Settings. In Claude Desktop, open **Settings → Desktop app → Extensions** (choose **Manage** if shown). Drop the file there or use **Advanced settings → Install extension**.
3. This community build is unsigned. Claude may show a publisher warning. Review the permissions, confirm the name **Open Backup UI** and version **1.4.0**, then choose **Install** if you trust the download.
4. Enter the Open Backup UI URL and the **MCP client token**. On the same computer, use the address and port where the app runs. From another computer, use the app’s HTTPS address with a certificate that computer trusts. Select **Save** and check that the extension is **Enabled**.
5. Start a new Claude chat and ask *“Use Open Backup UI to list the backup jobs my token can read.”* Use a token with VBR or Microsoft 365 selected for this check. You can review the token’s source permissions or revoke it in **Settings → MCP**.

## Verify the download

Run `Get-FileHash .\open-backup-ui.mcpb -Algorithm SHA256` in your Downloads folder in PowerShell. The expected SHA-256 for this release is `dc55c67784a0b535d047d1883e9a48245841bdda9b0a009565f2af3f7a29527c`.

The extension includes the desktop bridge. Claude connects from your computer to the URL you enter. [Claude Desktop installation guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) · [Open Backup UI project](https://github.com/jorgedlcruz/open-backup-ui)
