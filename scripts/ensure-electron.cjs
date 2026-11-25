const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

try {
    const dir = path.dirname(require.resolve('electron/package.json'))
    const ready =
        fs.existsSync(path.join(dir, 'path.txt')) && fs.existsSync(path.join(dir, 'dist'))
    if (!ready) {
        console.log('[postinstall] Downloading Electron binary...')
        spawnSync(process.execPath, [path.join(dir, 'install.js')], { stdio: 'inherit' })
    }
} catch (e) {
    console.warn('[postinstall] Electron check skipped:', e.message)
}
process.exit(0)