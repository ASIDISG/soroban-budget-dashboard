# Contributing to soroban-budget-dashboard

## Local setup

1. Install Node.js 24 (CI uses it; Vite 8 needs at least 20.19 or 22.12).
2. Clone the repository and install the locked dependencies:
   ```bash
   npm ci
   ```
3. Check your environment:
   ```bash
   npm run lint      # oxlint
   npm test          # Vitest with jsdom; the data API is mocked, no network
   npm run test:coverage  # the same tests with a coverage summary (what CI runs)
   npm run build     # tsc -b (type-checks src/, tests included), then vite build
   npm run size      # compressed size of the build against its limits
   ```
4. Run the app with `npm run dev` and open the URL Vite prints.

CI runs lint, the tests with coverage, the build and the size check, in that order, on every pull request to `main`. Vercel builds a preview of each pull request.

## Rules for changes

- **Never show invented numbers as measurements.** Sample data is allowed only when the UI labels it as sample data. Real numbers come from snapshots written by [soroban-budget-core](https://github.com/BudgetGate/soroban-budget-core).
- **The snapshot format belongs to core.** Read core's `SCHEMA.md` before changing how snapshots are parsed. Don't define fields here, and treat an unknown `schema_version` as an error rather than guessing.
- **Every state has a screen:** loading, empty, error and rate-limited. A blank chart is not an error state.
- **No secrets in the bundle.** Anything in a `VITE_*` environment variable ships to the browser, so never put a token there.
- **Strict TypeScript.** Strict mode is TypeScript 6's default (the tsconfig doesn't set it, so don't turn it off). No `any` without a comment saying why.
- **Tests** mock `fetchSnapshotHistory` with typed snapshot data. Check what the page shows, not implementation details.
- **Charts** must be readable without colour alone and show units.
- **Docs** for users live in [BudgetGate/docs](https://github.com/BudgetGate/docs), not in this repo.
- **Dependencies:** check that the existing stack can't do the job before adding one, and say why in the PR.

## Download size

CI compresses every file of the build and adds the sizes, with the change from the base branch, to the summary of the `Dashboard CI` run. It fails when the scripts, the styles or the other files (pages, pictures, fonts) together pass their limit in `.github/bundle-budget.json`, in bytes after gzip. The fonts loaded from Google Fonts are not part of the build, so they are not counted.

If it fails:

1. Run `npm run build` and `npm run size`. "Largest parts" lists the code each package adds, before it is minified and compressed.
2. Compare that list with the one on `main`. The usual cause is a new dependency, or an import that pulls in a whole library.
3. Use a smaller import, do without the package, or load the code later with `import()`.
4. If the growth is worth it, raise the limit in the same PR and say why.

## Malware scan

Every PR is scanned with ClamAV, dependencies included. `python3 .github/scripts/check_files.py` also rejects what a virus scanner can miss:

- hidden characters that make code read differently from what runs;
- programs, archives and other binary files. An image or font that belongs here must be listed in `.github/allowed-binaries.txt`;
- symbolic links, submodules, and editor or agent settings that can run commands when the folder is opened (`.vscode/`, `.cursor/`, `.claude/`, `.mcp.json`);
- an npm package that does not come from the npm registry under its own name, or any setting in `.npmrc` other than `ignore-scripts=true`. That setting stops dependencies from running code on your computer while they are installed; `npm test` and `npm run` still work.

A passing scan is not proof that a change is safe, so reviewers still read every line, above all changes to `.github/`, scripts and lockfiles.

## Submitting a PR

- Base your branch on `main`.
- Link the issue it resolves (`Closes #<n>`), and keep the change to that issue.
- Say in the PR what you ran and what you saw. For UI changes, say that you looked at the page in a browser (`npm run dev` or the Vercel preview) and what it showed.
- If you change what the app shows or how it loads data, open a matching PR in [BudgetGate/docs](https://github.com/BudgetGate/docs) and link the two.
