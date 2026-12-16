-- Estado singleton criptografado. O conteúdo mantém o envelope AES-256-GCM atual.
CREATE TABLE IF NOT EXISTS bot_state (
  id TEXT PRIMARY KEY CHECK (id = 'main'),
  sealed_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- Lease curta para impedir duas execuções do cron ao mesmo tempo.
CREATE TABLE IF NOT EXISTS run_lock (
  id TEXT PRIMARY KEY CHECK (id = 'scheduler'),
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_lock_expiry ON run_lock(expires_at);
