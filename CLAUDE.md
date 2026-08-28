# Job Hunter — CLAUDE.md

## What This Is

A Mac desktop application that automates job applications on behalf of the user.
The user fills in their profile, uploads their resume, and the app finds matching Easy Apply
positions on job platforms and lets the user review, apply, or dismiss them.

Ships as a `.dmg` installer for macOS.

---

## Tech Stack

| Layer | Choice | Reason |
|---|---|---|
| Desktop wrapper | **Electron** | Ships as .dmg; Node.js runtime lets Playwright run in-process |
| UI | **React + TypeScript** | Same as talent_bridge; familiar patterns |
| Styling | **Tailwind CSS** | Must match talent_bridge design system exactly |
| Icons | **Lucide React** | Same as talent_bridge |
| Headless browser | **Playwright** | Better stealth + selector stability vs Puppeteer |
| Database | **MySQL** (via `mysql2`) | Docker locally (`docker-compose.yml`); AWS-hosted MySQL in production later. Stores users, profile, job queue, applied history |
| Auth | Local login (`bcryptjs` + a persisted local session file) | Single-account login for now; signup UI comes later |
| Resume parsing | Basic PDF text extraction (no AI for now) | Prepared to add LLM parsing later |

---

## Design System

Mirrors `talent_bridge/frontend` exactly. Do NOT invent new patterns.

### Colors (Tailwind config)
```js
brand: {
  50:  '#eff6ff',
  100: '#dbeafe',
  500: '#3b82f6',
  600: '#2563eb',
  700: '#1d4ed8',
  800: '#1e40af',
  900: '#1e3a8a',
}
```

### Key UI patterns to reuse
- **Cards**: `bg-white rounded-xl shadow-sm border border-gray-200 p-5`
- **Sidebar**: `bg-brand-900`, collapsible, active item `bg-brand-700`, text `text-brand-100`
- **Form inputs**: `block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500`
- **Form labels**: `block text-sm font-medium text-gray-700 mb-1`
- **Primary button**: `bg-brand-600 text-white hover:bg-brand-700 rounded-md px-4 py-2 text-sm font-medium`
- **Tables**: `overflow-x-auto rounded-xl shadow-sm border border-gray-200` with thead `bg-gray-50 border-b border-gray-200`
- **Page layout**: sidebar on left (w-64 expanded / w-16 collapsed), main content offset with `ml-64` / `ml-16`
- **Topbar**: fixed at top, `h-16`, page title
- **Skeleton loaders**: animated pulse divs for loading states
- **Badges**: colored inline pills (e.g. match %, status)

---

## Application Architecture

### Electron Process Model

```
Main Process (Node.js)
├── Playwright automation (headless Chromium)
├── MySQL connection pool (mysql2) → Docker locally, AWS in prod
├── Local session file (userData/session.json) — "remember me" across restarts
├── File system (resume/cover letter storage)
└── IPC handlers (exposes APIs to renderer)

Renderer Process (React)
├── UI pages (login, profile, scan, queue, history, logs)
└── IPC calls to main process via contextBridge (preload.js)
```

### IPC API Surface (main ↔ renderer)

```ts
// Auth
ipcMain.handle('auth:login', (_, email, password) => ...)
ipcMain.handle('auth:logout')
ipcMain.handle('auth:me')  // returns current session's user or null

// Profile
ipcMain.handle('profile:get')
ipcMain.handle('profile:save', (_, data) => ...)
ipcMain.handle('profile:upload-resume', (_, filePath) => ...)
ipcMain.handle('profile:upload-cover-letter', (_, filePath) => ...)

// Scan
ipcMain.handle('scan:start', (_, platformId) => ...)  // e.g. 'dice'
ipcMain.on('scan:log', ...)  // streaming log events → renderer

// Jobs
ipcMain.handle('jobs:list', (_, filters) => ...)      // queue + filters
ipcMain.handle('jobs:apply', (_, jobId) => ...)
ipcMain.handle('jobs:dismiss', (_, jobId) => ...)
ipcMain.handle('jobs:history', (_, filters) => ...)
```

All handlers except `auth:*` require an active session (`requireAuth()` in
`electron/lib/auth.ts`) and scope their queries to the logged-in user's `user_id`.

---

## Platform Abstraction

All job platforms follow a common interface so new ones can be added cleanly.

```ts
abstract class JobPlatform {
  abstract readonly id: string;
  abstract readonly name: string;

  abstract login(credentials: Credentials): Promise<void>;
  abstract scan(profile: UserProfile): Promise<ScannedJob[]>;
  abstract apply(job: ScannedJob, profile: UserProfile): Promise<ApplyResult>;
}

class DicePlatform extends JobPlatform { ... }
// Future: class LinkedInPlatform extends JobPlatform { ... }
```

Platforms are registered in a registry and selected by `platformId` string. This is how
we stay open to adding LinkedIn and others without touching core logic.

---

## Database Schema (MySQL)

Local dev runs MySQL 8.0 via `docker-compose.yml` (`npm run db:up`); production points at an
AWS-hosted MySQL instance via the same `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD` env
vars. Every table below except `users` has a `user_id` FK — data is scoped per account, ready for
multiple users once signup exists.

### `users`
| column | type |
|---|---|
| id | INT PK AUTO_INCREMENT |
| full_name | VARCHAR(255) |
| email | VARCHAR(255) UNIQUE |
| password_hash | VARCHAR(255) (bcrypt) |
| created_at | DATETIME |
| updated_at | DATETIME |

No signup UI yet — the first (and any additional) user is created via `npm run db:seed`.

### `user_profile`
| column | type |
|---|---|
| user_id | INT PK, FK → users.id |
| full_name | VARCHAR(255) |
| email | VARCHAR(255) |
| phone | VARCHAR(50) |
| location | VARCHAR(255) |
| work_authorization | VARCHAR(100) |
| years_of_experience | INT |
| skills | JSON array |
| programming_languages | JSON array |
| databases | JSON array |
| job_titles | JSON array |
| resume_path | TEXT |
| cover_letter_path | TEXT |
| salary_min | INT |
| salary_max | INT |
| remote_preference | VARCHAR(20) ('remote' | 'hybrid' | 'onsite' | 'any') |
| created_at | DATETIME |
| updated_at | DATETIME |

### `jobs`
| column | type | notes |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| user_id | INT, FK → users.id | |
| platform | VARCHAR(50) | e.g. 'dice' |
| external_id | VARCHAR(255) | platform's job ID |
| title | VARCHAR(255) | |
| company | VARCHAR(255) | |
| location | VARCHAR(255) | |
| description | TEXT | |
| url | TEXT | |
| match_score | FLOAT | 0.0–1.0 |
| match_reasons | JSON array of strings | |
| status | VARCHAR(20) | 'queued' / 'applied' / 'dismissed' / 'skipped' |
| scanned_at | DATETIME | |
| applied_at | DATETIME | nullable |
| UNIQUE | (user_id, platform, external_id) | prevents duplicate scans per user |

### `scan_logs`
| column | type |
|---|---|
| id | INT PK AUTO_INCREMENT |
| user_id | INT, FK → users.id |
| platform | VARCHAR(50) |
| level | VARCHAR(10) ('info' / 'warn' / 'error') |
| message | TEXT |
| created_at | DATETIME |

---

## App Views / Navigation

No persistent sidebar. Navigation is a card-grid home screen, gated behind login.

```
Login (/login)                    ← true entry point, no session required
Home (/)                          ← card grid, requires an active session
├── Dashboard  → /dashboard       (status overview + recent activity)
├── Profile    → /profile
├── Scan       → /scan            (run bot, live logs, cancel)
├── Job Queue  → /queue           (jobs with status='queued')
└── History    → /history         (jobs with status='applied' or 'dismissed')
```

`App.tsx` checks `auth:me` on mount: no session → every route redirects to `/login`; with a
session → `/login` redirects to `/` and the routes above render normally.

Each inner page has a back-chevron in its Topbar that returns to /.
The Home page has no back button, but has a "Log out" action instead (clears the session and
returns to `/login`).

### Dashboard Page
- Stat cards: Total Scanned, In Queue, Applied Today, Applied Total, Dismissed
- Current bot status indicator: Idle / Scanning / Applying
- Recent activity feed: last N log entries across all runs
- Quick-action button: "Start Scan" shortcut

### Profile Page
- Form with all user_profile fields
- File upload for resume (PDF) and optional cover letter
- Save button

### Scan Page
- Platform selector (Dice for now)
- **Start Scan** button — triggers Playwright automation
- **Stop / Cancel** button — cancels the running scan mid-way
- "Bot is currently doing..." indicator — shows the current action in real-time
  (e.g. "Logging in to Dice...", "Scanning page 3 of results...", "Found: Senior React Developer at Acme Corp")
- Live scrolling log panel — streams all IPC `scan:log` events with timestamp + level
- Summary row when scan ends: X jobs found, Y new, Z already seen, N skipped

### Job Queue Page
- Table/card list of queued jobs
- Columns: Match %, Title, Company, Location, Date Found
- Per-row actions: **Apply** (runs automation) | **Dismiss**
- Match score shown as a colored badge (green ≥ 70%, yellow 40–69%, red < 40%)
- Clicking a row expands the job description

### History Page
- Same list layout but for applied/dismissed jobs
- Filter by status, date range, platform

---

## Job Matching Logic

Since we're not using AI for now, match score is calculated from structured data:

```
score = weighted sum of:
  - title keyword overlap          (weight: 0.30)
  - skills/tech stack overlap      (weight: 0.35)
  - experience range fit           (weight: 0.20)
  - location/remote match          (weight: 0.15)
```

Score is stored as a float (0.0–1.0). Match reasons are stored as an array of strings
explaining what matched (e.g. "React matches your skills", "Remote matches preference").

---

## Key Behaviors

### Duplicate prevention
- Jobs are keyed by `(user_id, platform, external_id)`. If a job was already scanned (any
  status) for that user, it is not re-added to the queue. The scan skips it silently.

### Apply flow (Dice Easy Apply)
1. Open job URL in headless Playwright browser
2. Click "Easy Apply" button
3. Fill in form fields from user profile (name, email, phone, work auth, etc.)
4. Upload resume PDF
5. Submit
6. On success: update job status to 'applied', record applied_at
7. On failure/unknown question: skip the job, log the failure reason

### Scan flow
- Logs stream in real-time to the Scan page log panel via IPC event `scan:log`
- Each log entry has: timestamp, level, message
- Scan can be cancelled mid-run

---

## Project Structure

```
job_hunter/
├── electron/
│   ├── main.ts              # Electron main process entry
│   ├── preload.ts           # contextBridge IPC exposure
│   ├── db/
│   │   ├── schema.ts        # MySQL DDL statements
│   │   └── queries/         # DB query functions (users, profile, jobs, logs)
│   ├── lib/
│   │   ├── auth.ts          # Session (login state) management
│   │   └── matching.ts      # Match score calculation
│   ├── platforms/
│   │   ├── base.ts          # Abstract JobPlatform class
│   │   ├── registry.ts      # Platform registry
│   │   └── dice/
│   │       ├── index.ts     # DicePlatform implementation
│   │       ├── scanner.ts   # Dice job scanning logic
│   │       └── applicator.ts# Dice Easy Apply logic
│   └── ipc/
│       ├── auth.ts          # Login/logout/session IPC handlers
│       ├── profile.ts       # Profile IPC handlers
│       ├── scan.ts          # Scan IPC handlers
│       └── jobs.ts          # Job queue IPC handlers
├── scripts/
│   └── seed-user.mjs        # Creates a login user (no signup UI yet)
├── src/
│   ├── App.tsx
│   ├── main.tsx
│   ├── pages/
│   │   ├── Login.tsx
│   │   ├── Profile.tsx
│   │   ├── Scan.tsx
│   │   ├── Queue.tsx
│   │   └── History.tsx
│   ├── components/
│   │   ├── layout/
│   │   │   ├── Sidebar.tsx
│   │   │   └── Topbar.tsx
│   │   └── ui/
│   │       ├── Button.tsx
│   │       ├── Badge.tsx
│   │       ├── Modal.tsx
│   │       └── Skeleton.tsx
│   ├── lib/
│   │   ├── ipc.ts           # Typed wrappers around window.electronAPI
│   │   └── matching.ts      # Match score calculation
│   └── globals.css
├── docker-compose.yml           # Local MySQL for dev
├── .env.example                 # DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD
├── tailwind.config.ts
├── tsconfig.json
├── package.json
└── electron-builder.config.js  # .dmg build config
```

---

## Build & Distribution

- `electron-builder` packages the app as a `.dmg` for macOS
- Playwright bundles Chromium — this is included in the app package
- `mysql2` and `bcryptjs` are pure JS — no native module rebuild needed
- A packaged/production build needs its own `DB_*` env configuration once pointed at the AWS
  database (local dev's `.env` + Docker MySQL won't exist on an end user's machine)

---

## Development Rules

- Follow talent_bridge component and style patterns exactly
- There is a single-session local login (`electron/ipc/auth.ts`); signup UI is not implemented
  yet — new users are created via `npm run db:seed`
- Local dev uses Docker MySQL (`docker-compose.yml`, `npm run db:up`); production will point at
  an AWS-hosted MySQL instance later — the connection is entirely env-driven
  (`DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD`), so that's a config change, not a
  rewrite
- Do not use AI/LLM APIs for now, but structure resume parsing so it can be swapped in later
- Streaming logs go through IPC events, not polling
- All Playwright code runs in main process only — never in renderer
- Use `contextBridge` to expose a typed `window.electronAPI` — no `nodeIntegration: true`
