# SecureShare with Identity & Access

The team’s four-service Compose project now includes registration and login in the existing Express API. The React login form opens the original file dashboard. Start everything from the folder containing docker-compose.yml.

## First run in WSL

1. Start Docker Desktop with WSL integration enabled.
2. Run `cp -n .env.example .env` and edit `.env`. For a fresh installation generate a separate value for each of JWT_SECRET and MASTER_KEY by running `openssl rand -hex 32` twice. Choose a PostgreSQL password (a random hexadecimal string works). Keep existing database credentials and the original MASTER_KEY when using existing data. The example JWT secret is rejected at startup.
3. Run `docker compose up -d --build` followed by `docker compose logs --tail=60 api`. Wait for “[init] database and storage ready”.
4. Open http://localhost:3000 and choose **Create account**. Use at least 12 characters with uppercase, lowercase, a number, and a special character. Registration needs an internet connection to the Pwned Passwords service. An unavailable check returns 503.
5. Sign in with the email and password. Logout or reloading the page clears the browser’s in-memory session. Tokens expire after one hour by default. Logout clears the local copy. A token issued before logout remains valid until expiry.

The existing file scanner needs VIRUSTOTAL_API_KEY for live scans and may submit sample files to VirusTotal. Use non-sensitive demo files. To stop the stack use `docker compose down`. Keep your .env private. If another copy is running, stop it before using the same ports. Compose uses a separate volume set by default when started under a different project name.

## Demo for your authentication presentation

- Run `curl -i http://localhost:4000/api/files` before login. Expect 401. The public /health endpoint still responds.
- Register Alice and Bob using distinct email addresses. In separate browser windows sign each in. Upload a small test file as Alice. Bob’s list should exclude it.
- In Postman, choose a local environment and set username, email and password. Login saves the returned token to that environment. Request an Alice file ID with Bob’s token. Expect 404. Request GET /api/scans as Bob. Expect 403.
- Fresh registrations always have the user role. If you need a local admin demo, a database operator can promote a specific existing account through PostgreSQL. Log in again after changing a role. Role changes take effect for newly issued tokens.
- Old files owned by demo-user have no verifiable account owner. They stay stored and are excluded from registered users’ file lists.
- This build supports password login. It preserves the original guard that refuses password-only login for an account already flagged for two-factor authentication. Enrollment and verification would be a separate feature.

## Files for the authentication presentation

| Component | Source |
|---|---|
| Account table | api/src/db/init.js |
| Register, login, rate limits and password hashing | api/src/routes/auto/auth.route.js |
| Password policy and breach lookup | api/src/auth/password.js and breach.js |
| Issue and verify JWTs | api/src/auth/session.js |
| Protected route groups | api/src/app.js |
| File ownership and admin access | api/src/routes/auto/files.route.js and scans.route.js |
| Login UI and authenticated file requests | web/src/App.jsx and web/src/FilesPage.jsx |

Run the API test suite from api/ with `npm ci`, `npm run lint`, and `npm test -- --coverage`. The auth integration tests use a mocked database and breach service and exercise the real Express and JWT paths. Build the client from web/ with `npm ci` and `npm run build`.
