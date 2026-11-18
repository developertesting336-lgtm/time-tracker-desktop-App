// Helper script to ensure prebuilt native binaries are linked and registered
// before electron-builder runs, avoiding unnecessary C++ compiler errors on Windows.
const fs = require('fs');
const path = require('path');

try {
  const electronPkg = require('electron/package.json');
  const { getAbi } = require('node-abi');
  const abi = getAbi(electronPkg.version, 'electron');
  const metaContent = `${process.platform}--${process.arch}--${abi}`;

  // 1. better-sqlite3: copy prebuild and create .forge-meta
  const sqliteDir = path.resolve(__dirname, '../node_modules/better-sqlite3');
  if (fs.existsSync(sqliteDir)) {
    const releaseDir = path.join(sqliteDir, 'build', 'Release');
    fs.mkdirSync(releaseDir, { recursive: true });

    const prebuildFile = path.join(sqliteDir, 'prebuilds', `${process.platform}-${process.arch}.node`);
    const targetFile = path.join(releaseDir, 'better_sqlite3.node');
    if (fs.existsSync(prebuildFile) && !fs.existsSync(targetFile)) {
      fs.copyFileSync(prebuildFile, targetFile);
    }
    fs.writeFileSync(path.join(releaseDir, '.forge-meta'), metaContent);
  }

  // 2. get-windows: create .forge-meta so @electron/rebuild skips rebuild
  const getWindowsDir = path.resolve(__dirname, '../node_modules/get-windows');
  if (fs.existsSync(getWindowsDir)) {
    const gwReleaseDir = path.join(getWindowsDir, 'build', 'Release');
    fs.mkdirSync(gwReleaseDir, { recursive: true });
    fs.writeFileSync(path.join(gwReleaseDir, '.forge-meta'), metaContent);
  }
} catch (err) {
  // If anything fails, don't crash postinstall
  console.warn('Warning: prepare-native script encountered an error:', err.message);
}
