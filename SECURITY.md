# Security

This repository is proprietary (see LICENSE). Its visibility is the owner's decision: it is temporarily public while the desk is built, so nothing
PRIVATE or RESTRICTED (host details, account facts, balances, key ids, course-derived text) may be committed. It holds no credentials and
must never hold one.

## Reporting

Report a suspected vulnerability or leak privately to the maintainers (`@Algorythmos-AI/maintainers`). Do not open a public
issue and do not put details in a commit message.

## Rules this code enforces

- The console's machine key is read from the file `/run/secrets/qd_console_key` on every read, never from an environment
  variable, never logged and never sent to the browser. A missing key means no read is made and every page says "unknown".
- Reads are GETs signed over `GET /path?query` (HMAC-SHA256, core's headers). The api checks them against the key's scope.
- Owner controls go through `/api/control/*`, which accepts only same-origin calls from the console's own page, forwards the
  Cloudflare Access token (and the arm step-up code) and never a machine header. The api verifies the owner and writes the audit.
- Every api answer is checked against the vendored contracts and the data-class denylist before it is drawn; a row that does
  not fit is skipped and counted. An `account_ref` that fails core's pattern (a run of four digits, an account tail) is such a
  row: it is never drawn.
- The console does not verify the Access token itself; Cloudflare Access at the edge and the api do. `proxy.ts` only refuses a
  request that did not pass through Access.
- Pages carry no account number. The image holds no tests, no fixtures and no key, and runs as uid 10011 on a read-only root.
- gitleaks runs in pre-commit; CI scans the image with Trivy and writes an SBOM.

## If a key is exposed

Only the owner holds and rotates keys. Tell the owner at once. A leaked console key: remove its entry from the api's
`scopes.json` (every call it makes is then refused) and replace the secret file.
