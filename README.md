# Secly

Secly is a local-first macOS tool for managing GitHub Actions variables, secrets, and environments from a local web UI and CLI.

Secly uses your local GitHub CLI session instead of managing its own OAuth token.

## Requirements

- Apple Silicon Mac (arm64). Intel Macs and Rosetta are not supported.
- GitHub account with access to the repositories you want to manage
- GitHub CLI (`gh`)
- Node.js 22 or 24 with npm

## Install

### GitHub with npx

```bash
npx chenghsj/secly ui
```

The first run downloads the repository into npm's cache, installs its runtime
dependency, and builds the packaged CLI and UI. Later runs can reuse that
cache.

Force npm to check GitHub for a newer default-branch revision with:

```bash
npx --prefer-online chenghsj/secly ui
```

Pin a release tag when you need a reproducible version:

```bash
npx chenghsj/secly#v0.2.0 ui
```

### From source

If you want to run Secly directly from this repository:

```bash
npm install
npm run ui
```

To create the optional source-checkout shim under `~/.local/bin`, run:

```bash
npm run setup-local
```

If you need to recreate the local shim after moving the repository, run:

```bash
npm run setup-local -- --force
```

## Upgrade

The short npx command follows the GitHub default branch. Normally, running it
again is enough; use `--prefer-online` when you need to force an update check.
If you run Secly from a source checkout:

```bash
git pull
npm install
```

## First Run

- `npx chenghsj/secly ui` starts the local UI on port `43127` by default.
- The browser opens automatically unless you pass `--no-open`.
- If port `43127` is already in use, Secly fails immediately instead of picking another port.
- On first launch, Secly creates local runtime state under `~/Library/Application Support/secly`.
- If GitHub CLI is not authenticated yet, use the `/connect` flow in the UI or run `npx chenghsj/secly login`.

Useful options:

```bash
npx chenghsj/secly ui --no-open
npx chenghsj/secly ui --port 44000
```

## Variables Screen

Choose a repository, switch scope, and manage repository or environment settings from one screen.

![Secly variables screen](docs/images/variables-screen.png)

## What You Can Do

- Launch the local web UI for repository and environment settings
- Reuse your local `gh` session for authentication
- List repositories you can manage from the CLI
- Create, update, and delete repository variables from the CLI
- Manage repository and environment variables and secrets from the web UI
- Lock individual entries locally to prevent accidental edits or deletes

## Entry Locking

Lock any variable or secret locally to prevent accidental edits or deletes. Lock state is stored in the local SQLite database and works across all four scopes. Orphaned locks are cleaned up automatically when the locked entry no longer exists on GitHub.

## CLI

```bash
npx chenghsj/secly ui
npx chenghsj/secly login
npx chenghsj/secly status
npx chenghsj/secly paths
npx chenghsj/secly uninstall
npx chenghsj/secly repos list
npx chenghsj/secly vars list owner/repo
npx chenghsj/secly vars set owner/repo NAME VALUE
npx chenghsj/secly vars delete owner/repo NAME
```

Notes:

- `npx chenghsj/secly login` delegates to GitHub CLI and reuses your local `gh` session.
- `npx chenghsj/secly status` prints runtime and GitHub CLI auth status.
- `npx chenghsj/secly paths` prints the local directories Secly uses.

## Troubleshooting

- If the UI says GitHub CLI is not authenticated, run `npx chenghsj/secly login` or complete the `/connect` flow.
- If a repository does not appear in the UI, confirm the current `gh` account can access it and that the login includes the `workflow` scope.
- If port `43127` is already in use, run `npx chenghsj/secly ui --port <port>` with another free port.
- If `secly` is not found after creating a source shim, make sure `~/.local/bin` is on your `PATH`, then rerun `npm run setup-local -- --force` if needed.

## Uninstall

`npx chenghsj/secly uninstall --force` removes Secly-managed local state under
your home directory. It does not remove npm's npx cache.

If you previously installed Secly through Homebrew, migrate without running
the Secly uninstall command so your existing data remains available:

```bash
brew uninstall secly
brew untap chenghsj/secly
npx chenghsj/secly ui
```

Useful options:

```bash
npx chenghsj/secly uninstall --dry-run
npx chenghsj/secly uninstall --force
```

## Data Locations

- Runtime data: `~/Library/Application Support/secly`
- Optional local shim from a source checkout: `~/.local/bin/secly`

## Development

For source development, project structure, packaging, and release workflows, see [docs/development.md](docs/development.md).
