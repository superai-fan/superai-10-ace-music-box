const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const { readFile } = require('node:fs/promises')
const { join, extname } = require('node:path')

const dist = join(app.isPackaged ? process.resourcesPath : join(__dirname, '..'), 'dist')
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
let authority
const server = createServer(async (req, res) => {
  if (req.headers.host !== authority || req.method !== 'GET') return res.writeHead(403).end()
  const path = req.url.split('?')[0]
  const file = path === '/' ? 'index.html' : path.slice(1)
  if (file !== 'index.html' && !/^assets\/[\w.-]+\.[\w]+$/.test(file)) return res.writeHead(404).end()
  try {
    const data = await readFile(join(dist, file))
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff' }).end(data)
  } catch { res.writeHead(404).end() }
})

function openStudio() {
  const window = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#0a0b0e',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.loadURL(`http://${authority}/`)
}
app.whenReady().then(() => {
  server.listen(0, '127.0.0.1', () => {
    authority = `127.0.0.1:${server.address().port}`
    openStudio()
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openStudio() })
  })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('will-quit', () => { server.close(); server.closeAllConnections() })
