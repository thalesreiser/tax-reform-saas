# Runbook: dashboard onboarding of an office (painel implantação)

Sets up the financial dashboard ([ADR 010](../adr/010-dashboard-module.md)) for one office: its
private Supabase Storage bucket for the raw client files. Decided by Thales on 2026-12-01: one
private bucket per office, created during onboarding following this plan, never automatically at
sign-up. Until it is done, uploads for that office answer 503 "Painel não implantado para este
escritório."

## Who

- **Runs it:** Thales, or someone he designates for that onboarding. It needs the Supabase service
  key of the environment, which only Thales holds.
- **Approves it:** Thales (the office has contracted the dashboard add-on).

## Before you start

- The office exists in the environment and you have its id (UUID), e.g. from the admin query
  `select id, name from offices` run by Thales, or from the office's audit trail.
- A machine with the repository checked out at the deployed version, Node.js 24 and pnpm 10.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` of the target environment (staging or production)
  in your shell environment only. Never write them to a file, a ticket, a chat or the protocol.

## Steps

1. Open the protocol record (template below) with the date, environment, office id and operator.
2. Build the API once: `pnpm --filter @trs/api build`.
3. Create or validate the bucket:

   ```sh
   cd apps/api
   pnpm storage:setup --office-id <office-uuid>
   ```

   Expected output: `OK: bucket painel-<office-uuid> created (private, 10485760 bytes).` or, when it
   already existed, `OK: bucket painel-<office-uuid> exists and is private.` The command is
   idempotent; running it twice is safe.

   - `REFUSED: ... is PUBLIC`: stop, do not upload anything, go to Rollback.
   - `WARNING: ... size limit ...`: the bucket exists with another size limit; set it to 10 MB in
     the Supabase dashboard (Storage, bucket settings) and run the command again.
   - `FAILED: ... status ...`: check the URL and key of the environment and run it again.

4. Clear the service key from the shell (`unset SUPABASE_SERVICE_ROLE_KEY`, or close the terminal).
5. Verify (below) and close the protocol record.

## Verification

- In the Supabase dashboard (Storage) the bucket `painel-<office-uuid>` exists, is marked
  **private**, has a 10 MB limit and the MIME types `text/csv` and
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.
- Signed in as a member of that office in the web app (or with the API), upload a fictional test
  CSV for a test client: `POST /v1/clients/:id/dashboard-uploads` answers 201. Delete the test
  client afterwards (the row goes with it; the test file is removed by retention, or delete it in
  the dashboard).
- The bucket's public URL for that object (`/storage/v1/object/public/painel-<office-uuid>/...`)
  answers 400/404, never the file.

## Protocol record

Kept in Thales's private onboarding records (not in this public repository). One entry per office
and environment:

| Field               | Value                                               |
| ------------------- | --------------------------------------------------- |
| Date and time       | 2026-12-01 14:00 BRT                                |
| Environment         | staging / production                                |
| Office id           | `<office-uuid>` (no office name in shared channels) |
| Bucket              | `painel-<office-uuid>`                              |
| Operator / approver | names                                               |
| Command output      | the `OK:` / `WARNING:` line                         |
| Verification        | private: yes; limit: 10 MB; test upload: 201        |
| Notes               | anything unusual, rollback if done                  |

Never record keys, URLs with tokens, file contents or client data.

## Daily refresh job

`.github/workflows/painel-refresh.yml` runs every day at 06:00 America/Sao_Paulo (and on manual
dispatch). It visits every office with at least one client mapping, refreshes each client and then
runs retention for that office (refresh runs older than 90 days and raw files past
`retain_until`). The workflow fails when any client or retention step fails; each failed client is
also recorded as a `failed` row in `dashboard_refresh_runs`.

A failed **scheduled** run opens (or comments on) one issue labelled `painel-refresh-failure` with
the run link and the counts of succeeded, failed and without-data clients (never ids or client
data); the next fully successful run closes it. The dashboard page also tells office members when
the data is older than 48 hours or the last refresh of that client failed.

Its secrets are **environment secrets** of the GitHub environment `painel-refresh` (decided by
Thales on 2026-12-01), set by Thales in the repository settings, never in a file:

| Name                           | Kind     | Value                                               |
| ------------------------------ | -------- | --------------------------------------------------- |
| `PAINEL_DATABASE_URL`          | secret   | connection string of a login member of `trs_job`    |
| `SUPABASE_URL`                 | secret   | project URL of the environment                      |
| `SUPABASE_SERVICE_ROLE_KEY`    | secret   | service key (Storage access)                        |
| `CONTA_AZUL_CLIENT_ID`         | secret   | Conta Azul app client id                            |
| `CONTA_AZUL_CLIENT_SECRET`     | secret   | Conta Azul app client secret                        |
| `CONTA_AZUL_TOKEN_KEY`         | secret   | token encryption key (ADR 011), base64 of 32 bytes  |
| `CONTA_AZUL_TOKEN_KEY_VERSION` | variable | key version, default 1                              |

Until the first three exist the workflow only prints a notice and succeeds. Without the Conta
Azul ones, Conta Azul clients fail and are recorded as failed runs.

## Rollback

- **Bucket public by mistake:** in the Supabase dashboard set it to private immediately; check the
  Storage logs for public reads of its objects; record it in the protocol and treat it as a
  personal-data incident if any object was read.
- **Onboarding cancelled:** the bucket can be emptied and deleted in the Supabase dashboard
  (Storage, bucket, Empty then Delete). Uploads then answer 503 again. Rows of
  `dashboard_uploads` for that office stay until the clients are deleted. The daily refresh job
  (`.github/workflows/painel-refresh.yml`) visits every office with a client mapping; for an office
  without a bucket it skips uploads and raw-file retention and prints a notice, so no list needs
  editing.
- **Wrong office id:** delete the empty bucket that was created and run the steps with the right id.
