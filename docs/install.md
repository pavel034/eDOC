# Installing eDoc: Test/UAT, Production and DR

The same Docker images run every environment. Only `.env`, the bank seed and the data differ.

## 1. Servers

| Environment | Purpose | Suggested size |
|---|---|---|
| Test/UAT | Bank users test each release; may hold demo data | 2 vCPU, 4 GB RAM, 50 GB disk |
| Production | Live data | 4 vCPU, 8 GB RAM, disk for 5 years of scanned documents (start at 500 GB) |
| DR | Standby copy of Production at another site | Same as Production |

Each server needs Linux (or Windows Server) with Docker Engine and the Compose plugin, and the bank's
internal DNS name for eDoc (for example `edoc.bank.local`). The servers need to reach: the mail gateway
(SMTP), Active Directory (LDAPS, 636), and the core banking API. Users reach only the web port.

## 2. First install

```bash
git clone <repository> /opt/edoc && cd /opt/edoc
git checkout <release tag>
cp .env.example .env
```

Fill in `.env`:

- `POSTGRES_PASSWORD`: long random value.
- `JWT_SECRET`: `openssl rand -hex 32`. Different on every environment.
- `APP_URL`: the address users type, e.g. `https://edoc.bank.local`.
- `ADMIN_PASSWORD`: the first administrator signs in with it and must change it at once.
- `SMTP_*`, `LDAP_*`: the bank's mail gateway and AD. Turn AD sign-in on later in Administration > Settings.
- `CBS_*`: the core banking connection, see [cbs-integration.md](cbs-integration.md). Keep `CBS_ADAPTER=mock` on Test/UAT until the bank's test CBS is reachable.
- `WEB_PORT`: the port the web app listens on (default 8080).
- `BANK_TIME_ZONE`: default `Asia/Dhaka`.

Then:

```bash
docker compose -p edoc up -d --build
docker compose -p edoc ps          # db, api, worker and web should be up
```

Migrations run on every API start. The bank seed (`BANK_SEED`) loads on first start and never
overwrites rows that exist, so `RUN_SEED=true` is safe to leave on.

### HTTPS

Put the bank's standard reverse proxy or load balancer (with the bank's certificate) in front of
`WEB_PORT`, and keep `WEB_PORT` reachable from the proxy only.

## 3. Test/UAT extras

Load demo data (made-up customers, one user per role, password `Demo#2026`):

```bash
docker compose -p edoc exec api node dist/db/cli.js demo --allow-production
```

`--allow-production` is needed because the containers run with `NODE_ENV=production`. Never run it on Production.
See [uat.md](uat.md) for the users and the test script.

## 4. Data migration (go-live weekend)

See [data-migration.md](data-migration.md). Rehearse it on Test/UAT with the same file first.

## 5. Upgrades

```bash
cd /opt/edoc
./deploy/backup.sh                         # always back up first
git fetch && git checkout <new release tag>
docker compose -p edoc up -d --build      # migrations run on start
```

To roll back, check out the previous tag and restore the backup taken before the upgrade.

## 6. Backups

`deploy/backup.sh` writes three files to `./backups` (or `BACKUP_DIR`): the database dump, a tar of
the uploaded documents, and their checksums. It deletes files older than `KEEP_DAYS` (30).
On Windows use `deploy\backup.ps1`.

Schedule it nightly, and copy the backups off the server:

```cron
30 1 * * *  cd /opt/edoc && DR_TARGET=edoc@dr-server:/opt/edoc/backups ./deploy/backup.sh >> /var/log/edoc-backup.log 2>&1
```

Restore drill (do one each quarter). Restore into a separate copy so the live installation is untouched,
compare row counts and open a few documents, then remove the copy:

```bash
WEB_PORT=8096 PROJECT=edoc-drill ./deploy/restore.sh backups/edoc-db-<stamp>.dump backups/edoc-uploads-<stamp>.tgz
docker compose -p edoc-drill down -v
```

On Windows: `$env:WEB_PORT=8096; deploy\restore.ps1 -Project edoc-drill -Dump ... -Uploads ...`, then the same `down -v`.

## 7. Disaster recovery

The DR server is installed exactly like Production (same release, its own `.env` with the **same**
`JWT_SECRET` and `APP_URL` as Production so links in sent emails keep working). Keep its stack stopped,
apart from receiving backups:

- Every night `backup.sh` on Production copies the backup to DR (`DR_TARGET`).
- Recovery point: up to 24 hours. For a smaller one, run `backup.sh` more often (it is safe during
  working hours), or ask the DBA to set up PostgreSQL streaming replication from Production's `db` to DR's.

To switch to DR:

1. On DR: `./deploy/restore.sh` with the latest backup files (type `RESTORE` when asked).
2. Point the DNS name (or the load balancer) at DR.
3. Sign in, open the dashboard and a few documents, and tell users.
4. The `worker` on DR sends reminders from then on. Do not run Production's worker at the same time.

To switch back, take a backup on DR and restore it on Production the same way.

## 8. Health and logs

- `GET /api/health` answers 200 when the API and database are up; point the bank's monitoring at it.
- Logs: `docker compose -p edoc logs -f api worker`.
- Administration > Audit log keeps every sign-in and change.
