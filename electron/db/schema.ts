export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INT PRIMARY KEY AUTO_INCREMENT,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE IF NOT EXISTS user_profile (
    user_id INT PRIMARY KEY,
    full_name VARCHAR(255),
    email VARCHAR(255),
    phone VARCHAR(50),
    location VARCHAR(255),
    work_authorization VARCHAR(100),
    years_of_experience INT,
    skills JSON,
    programming_languages JSON,
    \`databases\` JSON,
    job_titles JSON,
    resume_path TEXT,
    cover_letter_path TEXT,
    salary_min INT,
    salary_max INT,
    remote_preference VARCHAR(20) DEFAULT 'any',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS jobs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    platform VARCHAR(50) NOT NULL,
    external_id VARCHAR(255) NOT NULL,
    title VARCHAR(255),
    company VARCHAR(255),
    location VARCHAR(255),
    description TEXT,
    url TEXT,
    match_score FLOAT DEFAULT 0,
    match_reasons JSON,
    status VARCHAR(20) DEFAULT 'queued',
    scanned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    applied_at DATETIME,
    last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    failure_reason TEXT,
    UNIQUE KEY uniq_user_platform_job (user_id, platform, external_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS scan_logs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    platform VARCHAR(50),
    level VARCHAR(10) DEFAULT 'info',
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
]

// Columns added after the initial release — CREATE TABLE IF NOT EXISTS above won't
// alter a table that already exists, so these run every startup and rely on the
// caller swallowing "duplicate column" errors (see initDb() in index.ts).
export const MIGRATION_STATEMENTS = [
  `ALTER TABLE jobs ADD COLUMN last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE jobs ADD COLUMN failure_reason TEXT`,
  // Which live-log panel a line belongs to — 'fetch' (scanning/detail-fetch) or
  // 'apply' (running the Easy Apply wizard). Nullable so old rows just render blank.
  `ALTER TABLE scan_logs ADD COLUMN phase VARCHAR(10)`,
  // Admin-set access TTL (set via `npm run db:seed -- --ttl`). NULL = no expiration.
  // Once passed, the user is blocked from logging in / continuing to use the app —
  // see requireAuth()/restoreSession() in electron/lib/auth.ts. Never deletes the user.
  `ALTER TABLE users ADD COLUMN access_expires_at DATETIME NULL`,
  // Admin-set per-user daily apply cap (set via `npm run db:seed -- --daily-limit`).
  // Must be set explicitly for every user — getDailyApplyLimit() in
  // electron/db/queries/users.ts throws if it's still NULL, rather than
  // silently falling back to a hardcoded default.
  `ALTER TABLE users ADD COLUMN daily_apply_limit INT NULL`,
]
