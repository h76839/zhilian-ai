const { app, BrowserWindow, Menu, net, protocol, session, shell } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.join(__dirname, '..', 'dist')
const entry = 'zhilian://app/index.html'

// 独立的本地来源支持 IndexedDB、ES 模块和 PDF Worker，只开放打包后的静态目录。
protocol.registerSchemesAsPrivileged([{
  scheme: 'zhilian',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

function serveAsset(request) {
  const url = new URL(request.url)
  if (url.host !== 'app' || request.method !== 'GET') return new Response(null, { status: 403 })
  try {
    const name = decodeURIComponent(url.pathname.slice(1))
    if (!name || /[\\:\0]/.test(name) || name.split('/').some(part => !part || part === '..' || part === '.')) {
      return new Response(null, { status: 404 })
    }
    const file = path.resolve(root, name)
    if (!file.startsWith(root + path.sep)) return new Response(null, { status: 403 })
    return net.fetch(pathToFileURL(file).href)
  } catch {
    return new Response(null, { status: 400 })
  }
}

function external(value) {
  if (!URL.canParse(value)) return
  const url = new URL(value)
  if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password) return
  void shell.openExternal(url.href).catch(() => console.warn('无法打开外部链接'))
}

function openWindow() {
  const win = new BrowserWindow({
    title: '知练 AI', width: 1280, height: 820, minWidth: 960, minHeight: 640,
    icon: path.join(root, 'icon-512.png'), backgroundColor: '#f5f8f7', autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] === entry) return
    event.preventDefault()
    external(url)
  })
  void win.loadURL(entry)
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  protocol.handle('zhilian', serveAsset)
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write')
  })
  openWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
