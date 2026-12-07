# Run the standalone release

The `open-backup-ui-v1.4.0-standalone.zip` artifact contains the production build, its runtime dependencies, public images, and documentation. GitHub Actions builds it on **Ubuntu Linux x64 with Node.js 20**. Its bundled native dependencies make it a Linux release; for Windows, macOS, or another architecture, use the source ZIP and install/build on that platform.

Extract the entire archive and open a terminal inside the extracted application directory. Keep `server.js`, `node_modules`, `.next`, `public`, `scripts`, and `lib` together. The standalone archive is already built; it does not require `npm ci` or `npm run build`.

## Start over HTTP

With a compatible Node.js runtime installed:

```bash
node server.js
```

Open `http://localhost:3000/connect`. To change the listening address or port on Linux:

```bash
HOSTNAME=127.0.0.1 PORT=3000 node server.js
```

Configure connections from the application. See [deployment and access requirements](docs/deployment.md) before making the instance available to other people.

## Optional managed HTTPS

Install OpenSSL and make its executable available on `PATH` before the first start. From the same application directory:

```bash
node scripts/https-server.cjs
```

Open `https://localhost:3443/connect`. The first run creates an installation-specific self-signed certificate. `HTTPS_PORT` and `HTTPS_BIND` configure the listener; `OPENSSL_BIN` can point to another OpenSSL executable. Set a server-side `HTTPS_ADMIN_TOKEN` to enable certificate replacement through **Administration → Settings → HTTPS & certificates**. See the [HTTPS guide](docs/https.md) for token requirements, trusted certificates, and persistence.

Run either the HTTP server or the HTTPS launcher for an instance. The HTTPS launcher starts and manages its own internal HTTP server.

## Share a read-only kiosk

Open **Protection Pulse → Kiosk Builder → Share** to publish a board. The guest hostname serves the read-only board on the same port as the UI. For a TV or another computer, set `KIOSK_PUBLIC_ORIGIN` to the guest hostname those devices can reach. See [Guest access on the UI port](docs/labs.md#guest-access-on-the-ui-port).

For deployments that use a dedicated viewer port, the archive also includes the kiosk gateway. Configure the listener and run `node scripts/kiosk-server.cjs` alongside the UI. See [Optional separate listener](docs/labs.md#optional-separate-listener).

## Read-only MCP access

On the app host, open the console at its loopback address and select **Settings → MCP → Enable MCP**. Under **Client tokens**, name the client, select its sources, choose a lifetime and create the token. Use it as an HTTP Bearer token at the displayed Streamable HTTP URL. For Claude Desktop Chat, select **Install for Claude Desktop**, open the downloaded extension and enter the app URL and client token. Review expiration dates and revoke tokens under **Manage client tokens**. See the [MCP setup and remote management guide](docs/deployment.md#connect-an-mcp-client), [Codex setup](docs/deployment.md#connect-codex) and [Claude Desktop setup](docs/deployment.md#connect-claude-desktop-to-a-local-or-private-instance).

Loopback HTTP works by default. For remote access through the managed HTTPS listener, set `OPEN_BACKUP_MCP_ORIGIN` to its full HTTPS origin. An external TLS reverse proxy must additionally overwrite the `x-mcp-proxy-token` request header with a random secret of at least 32 characters matching `OPEN_BACKUP_MCP_PROXY_TOKEN`, preserve the requested Host and set `X-Forwarded-Proto` to `https`.

## Upgrades and source files

Keep runtime `data/` and the instance's encryption key when upgrading. Neither archive includes an existing installation's credentials or runtime state. Follow the [persistence and upgrade guide](docs/deployment.md#persistent-storage-and-upgrades).

To develop, rebuild, or run on another platform, use `open-backup-ui-v1.4.0.zip`, the source archive, and follow [README](README.md). Both archives include the [v1.4.0 release notes](docs/releases/v1.4.0.md), deployment guides, and the existing [Operations screenshot gallery](docs/releases/v1.0.0-gallery.md).
