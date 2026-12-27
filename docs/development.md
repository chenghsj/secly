# Development Guide

This file collects the repo-internal workflow for Secly. For end-user install
and daily usage, see [../README.md](../README.md).

## Working From Source

Secly is `gh-first`: authentication is delegated to the locally installed
GitHub CLI instead of an app-managed callback flow.

Prerequisites:

- Apple Silicon Mac (arm64). Intel Macs and Rosetta are not supported.
- Node.js 22 or 24
- npm
- GitHub CLI (`gh`)

Common commands:

```bash
npm install
npm run ui
npm run dev
npm run cli -- --help
```

- `npm run ui` serves the built production UI through the source CLI.
- `npm run dev` runs the Vite development server with HMR.
- `npm run setup-local` explicitly creates a local shim when you want
  `secly ...` from the source checkout.

## Project Structure

```text
secly/
├── bin/                     # CLI launcher and runtime guard
├── scripts/                 # Git package, release, and local setup helpers
├── src/
│   ├── cli/                 # CLI command surface
│   ├── components/app/      # Product shell, theme, locale UI
│   ├── components/ui/       # Shared UI components
│   ├── features/variables/  # Read model, mutations, presenter, and UI
│   ├── lib/                 # Product constants and shared helpers
│   ├── messages/            # en / zh-CN / zh-TW dictionaries
│   ├── routes/              # TanStack Start file routes
│   └── server/              # Local paths, gh auth, and data layer
├── .github/workflows/       # Release automation
├── dist/                    # Ignored build and Git package output
├── package.json
└── README.md
```

## Auth And Architecture

1. The web UI reads local auth with `gh auth status --json hosts`.
2. If no usable session exists, `/connect` delegates login to the local CLI.
3. `secly login` runs GitHub CLI's browser login with the `workflow` scope.
4. The local server reuses that session for repository and Actions settings
   operations; Secly does not store an app-managed OAuth token.
5. Reads reuse a signed-in auth status for up to five seconds. Writes, login,
   and account changes always check GitHub CLI again.
6. Reads run alongside the auth check, but their results are only used once it
   confirms the session. At most 20 `gh` reads run at a time.
7. Runtime data remains under `~/Library/Application Support/secly`.

The Variables screen keeps orchestration split across focused seams:

- `read-model/` owns loading, caching, refresh, and stale-request protection.
- `mutations/` owns setting changes and their read-model updates.
- `models/use-variables-page-presenter.tsx` adapts those models for the route.

`src/routes/variables.tsx` composes those seams. Keep new loading and mutation
behavior behind their interfaces instead of rebuilding orchestration there.

## GitHub npx Package

End users run the default branch directly from GitHub:

```bash
npx chenghsj/secly ui
```

The package lifecycle uses two hooks around the same build:

- `prepare` creates the build when npm installs Secly as a Git dependency.
- `prepack` always refreshes the build before `npm pack`.

Both paths invoke:

```bash
npm run build:git-package
```

The build creates the packaged CLI under `dist/runtime`, adds the Git package
marker, keeps the Vite client output, and bundles the Vite server output into a
single production `dist/server/server.js`. The root `files` allowlist packages
only `bin`, `dist`, and the README.

All JavaScript dependencies are bundled except `better-sqlite3`. That package
stays as the sole runtime dependency so npm installs a native module compatible
with the caller's Node.js 22 or 24 runtime. Do not copy a precompiled
`better_sqlite3.node` into the package.

The packaged runtime:

- does not expose `secly install`
- does not support `ui --rebuild`
- does not create `~/.local/bin/secly`
- does not write an npx cache path to `install-state.json`

Run the end-to-end package check with:

```bash
npm run test:github-package
```

This packs the checkout, installs it into isolated HOME and npm cache roots,
checks package contents and CLI mode, starts the UI, exercises the app route,
and verifies that no persistent shim or install state was created.

## Release

`scripts/release-contract.mjs` owns the package version, matching `v<version>`
tag, and GitHub repository identity. `.github/workflows/release.yml` runs on
matching tags and:

- runs checks, unit tests, and the Git package smoke test on Node.js 22 and 24
- installs the pushed tag through its GitHub package spec
- creates the GitHub Release after validation succeeds

Release checklist:

1. Update `package.json` and `package-lock.json` to the next version.
2. Run `npm run check`, `npm test`, and `npm run test:github-package`.
3. Confirm `npm pack --dry-run` contains only intended runtime files.
4. Create and push the matching `v<version>` tag.
5. Verify both Node.js jobs, the tagged npx smoke, and the GitHub Release.

Do not publish Secly to the npm registry. Homebrew formula and tap generation
are no longer part of this repository's release contract.

## Local Data And Install Boundary

Runtime data lives under:

```text
~/Library/Application Support/secly
```

The optional source-checkout shim lives at:

```text
~/.local/bin/secly
```

Only `npm run setup-local` creates that shim. The GitHub npx package never
creates or removes it. Uninstall removes Secly-managed runtime state but does
not delete a source checkout or npx cache.

## Database

The SQLite schema, client, and lock utilities live under `src/server/db`, and
`drizzle.config.ts` configures the Drizzle tools. Secly has no migrations.

Opening the database creates any missing tables through
`src/server/db/ensure-tables.ts`. It never alters existing tables, so update it
together with `schema.ts` when you add a table.

```bash
npm run db:generate
npm run db:studio
npx drizzle-kit push
```

## Quality Checks

```bash
npm run check
npm test
npm run build:git-package
npm run test:github-package
```
