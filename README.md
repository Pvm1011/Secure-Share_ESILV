# SecureShare

**Open the site: [http://localhost:3000](http://localhost:3000)** (after `docker compose up -d --build`)

Secure file sharing for organizations. Files are encrypted, checked for viruses, then shared with other users or with a link.

Team CDOF2: Kenth-Ashley Dizon, Maxime Howiller, Dylan Youssouf, Pranav Mane.

## Features

- **Accounts**: register and log in (JWT). Passwords need 12+ characters and are checked against Have I Been Pwned.
- **Files**: upload (10 files max, 32 MB each), download, rename, delete, folders. Encrypted with AES-256-GCM.
- **Sharing**: with another user (read-only) or with a link (expiration, optional password, download limit). Everything can be revoked.
- **Virus scan**: every upload is scanned. Only clean files can be downloaded or shared. Admins see the quarantine on the Security page and can rescan, release or delete a file.

## Run it

You need Docker Desktop.

1. `cp -n .env.example .env`, then fill in `.env`:
   - `JWT_SECRET` and `MASTER_KEY`: generate each with `openssl rand -hex 32`
   - `POSTGRES_PASSWORD`: any password
   - `VIRUSTOTAL_API_KEY`: free key from virustotal.com
2. `docker compose up -d --build`
3. Wait for `[init] database and storage ready` in `docker compose logs api`
4. Open http://localhost:3000 and create an account

Stop with `docker compose down`. The API runs on http://localhost:4000.

Keep your `MASTER_KEY`: if you lose it, stored files can't be decrypted. Never commit `.env`.

## Admin account

There is no default admin. To get one:

1. Create an account on http://localhost:3000
2. Give it the admin role (replace the email):
   ```bash
   docker compose exec postgres psql -U secureshare -d secureshare -c "UPDATE users SET role = 'admin' WHERE email = 'you@example.com';"
   ```
3. Log out and log in again. A **Security** button appears above your files.

## Virus scan

A new file is `pending` while it waits in the queue. Then:

1. Its real type is read from its first bytes. A program renamed `.pdf` is blocked at once.
2. Its hash is looked up on VirusTotal. Known file: done, content never sent.
3. Unknown file: it is sent to VirusTotal and we wait for the result.

Result: `clean`, `malicious`, `suspicious` or `error`. Only `clean` files can leave the platform (403 otherwise).

In `.env`, `VIRUSTOTAL_UPLOAD=false` never sends file content, and `VIRUSTOTAL_DELAY_MS` sets the pause between calls (free plan: 4 per minute).

On the Security page (see [Admin account](#admin-account)), admins see the quarantine and the scan history. They can rescan, release (mark as clean) or delete a blocked file. Releases and deletions are logged with the admin and the date.

## API

Every route needs `Authorization: Bearer <token>`, except `/api/auth` and `/api/public`.

| Area | Routes |
|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login` |
| Files | `/api/files`, `/api/files/:id`, `/api/files/:id/download` |
| Folders | `/api/folders`, `/api/folders/:folderId` |
| Sharing | `/api/files/:fileId/shares`, `/api/folders/:folderId/shares`, `/api/shares`, `/api/shared-with-me` |
| Links | `/api/files/:fileId/links`, `/api/links`, `/api/public/links/:token` |
| Scans (admin) | `GET /api/scans`, `POST /api/scans/:fileId`, `GET /api/quarantine`, `POST /api/quarantine/:fileId/release`, `DELETE /api/quarantine/:fileId`, `GET /api/quarantine/actions` |

Postman collection: [postman/](postman/). Run Register and Login first.

## Tests

From `api/`: `npm ci`, `npm run lint`, `npm test -- --coverage`.

External services are mocked, so tests run without Docker. The CI runs the same commands and fails under 80% coverage. It also lints and builds the site (`web/`: `npm ci`, `npm run lint`, `npm run build`).
