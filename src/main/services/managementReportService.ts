// Main-process client for GET /api/analytics/management-report and safe PDF export.
import { BrowserWindow, dialog, net } from 'electron'
import { randomUUID } from 'crypto'
import * as fs from 'fs/promises'
import * as os from 'os'
import * as path from 'path'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'
import {
  buildManagementReportHtml,
  escapeHtml,
  type ManagementReportDto
} from './managementReportHtml'

export type ManagementReportResponse = ManagementReportDto
export { buildManagementReportHtml, escapeHtml }

export class ManagementReportApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ManagementReportApiError'
  }
}

export function assertManagementReportRole(
  auth: { authenticated: boolean; user?: { role?: string | null } | null },
  allowed: Array<'super_admin' | 'admin'> = ['super_admin', 'admin']
): void {
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as 'super_admin' | 'admin')
  ) {
    throw new Error('Forbidden: insufficient permissions for management reports')
  }
}

export async function getManagementReport(filter: {
  from?: string
  to?: string
} = {}): Promise<ManagementReportResponse> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }
  const params = new URLSearchParams()
  if (filter.from) params.set('from', filter.from)
  if (filter.to) params.set('to', filter.to)
  const qs = params.toString()
  const pathUrl = `/api/analytics/management-report${qs ? `?${qs}` : ''}`

  const doRequest = (token: string): Promise<Response> =>
    net.fetch(`${getServerUrl()}${pathUrl}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000)
    })

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) throw new Error('Session expired. Please sign in again.')
    token = await getAccessToken()
    res = await doRequest(token)
  }

  const text = await res.text()
  let parsed: Record<string, unknown>
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }
  if (!res.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error.trim() : ''
    throw new ManagementReportApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }
  return parsed as unknown as ManagementReportResponse
}

export async function exportManagementReportPdf(
  report: ManagementReportResponse
): Promise<{ saved: boolean; filePath?: string }> {
  const saveResult = await dialog.showSaveDialog({
    title: 'Export Management Report PDF',
    defaultPath: `management-report-${report.from}-to-${report.to}.pdf`,
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
  })

  if (saveResult.canceled || !saveResult.filePath) {
    return { saved: false }
  }

  const html = buildManagementReportHtml(report)
  const tempHtmlPath = path.join(os.tmpdir(), `tt-management-report-${randomUUID()}.html`)
  let win: BrowserWindow | null = null

  try {
    await fs.writeFile(tempHtmlPath, html, 'utf8')
    win = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        javascript: false
      }
    })
    await win.loadFile(tempHtmlPath)
    const pdfBuffer = await win.webContents.printToPDF({ printBackground: true })
    await fs.writeFile(saveResult.filePath, pdfBuffer)
    return { saved: true, filePath: saveResult.filePath }
  } finally {
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
    await fs.unlink(tempHtmlPath).catch(() => {})
  }
}
