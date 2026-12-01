/**
 * Creates the database tables if they do not exist yet.
 * Called once when the API starts (see src/index.js).
 */
import { query } from '../config/db.js'

export async function initDb () {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
      two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS files (
      id             UUID PRIMARY KEY,
      owner_id       TEXT NOT NULL,
      original_name  TEXT NOT NULL,
      mime_type      TEXT,
      size_bytes     BIGINT NOT NULL,
      storage_key    TEXT NOT NULL UNIQUE,
      scan_status    TEXT NOT NULL DEFAULT 'pending',
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)

  // SCRUM-14: encryption columns (added to existing databases too)
  await query(`
    ALTER TABLE files
      ADD COLUMN IF NOT EXISTS enc_key        BYTEA,
      ADD COLUMN IF NOT EXISTS enc_iv         BYTEA,
      ADD COLUMN IF NOT EXISTS enc_tag        BYTEA,
      ADD COLUMN IF NOT EXISTS content_sha256 TEXT
  `)
}
