# AGENTS.md: rules for automated contributors in quantdesk-console

This is the dashboard of a live-money trading platform. It shows the desk and carries the owner's kill, disarm and arm to the api.

## Owner-only (D-030)

The owner alone:

- opens and funds the brokerage account;
- holds and enters keys (including the console's machine key and the Access configuration);
- sets every dollar limit;
- arms trading sessions.

Agents never see a key, reach the host or the cloud project, arm trading, or place an order. No agent calls `/api/control/*` on a
deployed console, and no test or script does either except against the local mock api under `test/`.

## Rules

1. **Real money, no dummies.** Nothing that ships may contain a fixture mode, a demo switch, a seeded data path or a dry-run flag.
   The seeded desk lives only under `test/` (`test/fixtures`, `test/mock-api`), and `pnpm doubles` fails the build on any shipped
   file or folder named `*fake*`, `*stub*`, `*shadow*`, `*sim*`, or a test folder, in `src/` and in the built app.
   No setting, flag or default selects an environment. The owner's account policy may name `env: paper` for the one
   paper account he opened for QuantDesk (D-032); core derives from it only the trading hosts, the key-pair file names
   and the account-prefix direction, and no code in the order path branches on it (the page prefix, the api's
   `ENV_MISMATCH` check and the console's label may).
2. **Keys are the owner's.** The console key is a file under `/run/secrets` (`QD_SECRETS_DIR` may name another folder in tests: a path,
   never a value). No `.env` loading, no secret in an environment variable, no key in a log, a page or a test file (tests make a random one per run).
3. **Reads only through `src/lib/api.ts`.** One typed client signs every GET. Pages are server components and are all dynamic: read the
   route table after `pnpm build`; a data page that is static would show "unavailable" forever.
4. **Copy, never import, from `trading-lab-research`**, only at `96b66c09` via `git show`. Every ported file starts with
   `// Ported from trading-lab-research@96b66c09 <path>; changes: <one line>`. Nothing RESTRICTED is copied: no `research/specs/**`,
   `knowledge/**`, hypothesis or decision prose, setup names or headlines. No "paper" wording and no production decision ids in code, except the environment label (`PAPER`) that
   the console shows from the snapshot's `env` (D-032), in the banner, the arm dialog and the Switch dialog only.
5. **D-016.** No `Co-Authored-By` trailer and no AI-tool mention anywhere: commits, PR text, code, docs.
   Author and committer: `skalaliya <skalaliya@gmail.com>`.
6. **Contracts** are core's. `contracts/` is a verbatim vendored copy with its lock; `src/gen/` is generated from it
   (`pnpm contracts:write`), and `pnpm contracts:check` fails on any drift. A core bump re-vendors in the same commit as `CORE_SHA`.
7. **Never "all clear" on a guess.** A failed read, a 404, a stale snapshot or two sources that disagree is *unknown* or *late*
   everywhere, including the "protected at broker" badge and the safety panel. State is never shown by colour alone: icon and word.
8. **Controls show what happened.** Every control shows the api's answer and its audit entry, or says it took effect and was not audited,
   or that it was not confirmed. The arm form has no default dollar figure.
9. **Pages and logs carry no secret, no account number, no signature.** Chart components draw no symbol.
10. **Branches and releases.** `integration` is the default branch: branch from `origin/integration`, run `pnpm check` and
    `pnpm test:e2e`, open the PR into `integration`, let the required `ci` checks `test` and `image` pass, squash-merge.
    `main` is the release branch: it takes only a release PR from `integration`, merged by the owner with a merge commit, never
    squashed. The first release (#8, 2026-12-06) is on `main`. The host deploys by image digest, so a merge to `main`
    changes nothing that runs until the owner's `qd-deploy`; `qd-deploy-notify` in quantdesk-infra pages when `main`'s image
    is newer than the host's.
