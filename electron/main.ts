import { config as loadEnv } from 'dotenv'
import { app, BrowserWindow, dialog, shell, ipcMain } from 'electron'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

// Dev: reads job_hunter/.env (local Docker MySQL). Packaged: reads the .env bundled
// into Resources by electron-builder (see resources/.env, gitignored — points at
// the AWS RDS instance). Same DB_HOST/PORT/NAME/USER/PASSWORD surface either way.
loadEnv({ path: app.isPackaged ? join(process.resourcesPath, '.env') : join(process.cwd(), '.env') })
import { initDb } from './db/index.js'
import { restoreSession } from './lib/auth.js'
import { registerAuthIpc } from './ipc/auth.js'
import { registerProfileIpc } from './ipc/profile.js'
import { registerScanIpc } from './ipc/scan.js'
import { registerJobsIpc } from './ipc/jobs.js'
import { registerDashboardIpc } from './ipc/dashboard.js'
import { registerPlatformsIpc } from './ipc/platforms.js'
import { registerAutoApplyIpc } from './ipc/autoApply.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

let mainWindow: BrowserWindow | null = null

async function createWindow() {
  try {
    await initDb()
  } catch (err) {
    dialog.showErrorBox(
      'Database unavailable',
      `Could not connect to MySQL.\n\nRun "npm run db:up" to start it, then relaunch the app.\n\n${(err as Error).message}`
    )
    app.quit()
    return
  }
  await restoreSession()

  registerAuthIpc()
  registerProfileIpc()
  registerScanIpc()
  registerJobsIpc()
  registerDashboardIpc()
  registerPlatformsIpc()
  registerAutoApplyIpc()

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f9fafb',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
    mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }
}

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

ipcMain.handle('app:version', () => app.getVersion())
