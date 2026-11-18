# Preload Scripts

This folder contains preload scripts that run in a privileged context before web content loads.
It serves as a secure bridge between the Node.js main process and the React renderer process using Electron's `contextBridge`.
