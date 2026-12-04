import { createClient, type SupabaseClient } from 'supabase'
import { PDFDocument, PDFName } from 'pdf-lib'

const ADOBE_API_ORIGIN = 'https://pdf-services.adobe.io'
const DOCUMENT_BUCKET = 'county-documents'
const STANDARD_MAX_STORAGE_FILE_SIZE = 25 * 1024 * 1024
const ZONING_MAX_STORAGE_FILE_SIZE = 50 * 1024 * 1024

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type StartRequest = {
  action: 'start'
  sourcePath: string
  outputPath?: string
  documentTitle?: string
  language?: string
  reportPath?: string
  generateReport?: boolean
  shiftHeadings?: boolean
}

type StatusRequest = {
  action: 'status'
  pollingUrl: string
  outputPath: string
  originalPath?: string
  documentTitle?: string
  language?: string
  reportPath?: string
  generateReport?: boolean
}

type CheckerStartRequest = {
  action: 'checker-start'
  sourcePath: string
  reportPath?: string
}

type CheckerStatusRequest = {
  action: 'checker-status'
  pollingUrl: string
  sourcePath: string
  reportPath: string
}

type RestoreBackupRequest = {
  action: 'restore-backup'
  backupPath: string
  outputPath: string
}

type ImportExternalZoningRequest = {
  action: 'import-external-zoning'
  documentKey: string
}

type FunctionRequest = StartRequest | StatusRequest | CheckerStartRequest | CheckerStatusRequest | RestoreBackupRequest | ImportExternalZoningRequest

type AdobeAsset = {
  assetID?: string
  downloadUri?: string
}

class HttpError extends Error {
  status: number
  details?: unknown

  constructor(status: number, message: string, details?: unknown) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.details = details
  }
}

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders })
}

function requireEnvironment(name: string) {
  const value = Deno.env.get(name)?.trim()
  if (!value) throw new HttpError(500, `${name} is not configured.`)
  return value
}

function getSupabasePublishableKey(request: Request) {
  const requestKey = request.headers.get('apikey')?.trim()
  if (requestKey) return requestKey

  const configuredKeys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')
  if (configuredKeys) {
    try {
      const keys = JSON.parse(configuredKeys) as Record<string, string>
      if (keys.default) return keys.default
    } catch {
      throw new HttpError(500, 'Supabase publishable keys are misconfigured.')
    }
  }

  return requireEnvironment('SUPABASE_ANON_KEY')
}

async function getAdminClient(request: Request) {
  const authorization = request.headers.get('Authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!authorization || !token) throw new HttpError(401, 'Sign in before auto-tagging a PDF.')

  const supabase = createClient(
    requireEnvironment('SUPABASE_URL'),
    getSupabasePublishableKey(request),
    {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  )

  const { data: userData, error: userError } = await supabase.auth.getUser(token)
  if (userError || !userData.user) throw new HttpError(401, 'Your session is invalid or expired.')

  const { data: administrator, error: adminError } = await supabase
    .from('calendar_admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle()

  if (adminError || !administrator) throw new HttpError(403, 'County administrator access is required.')
  return { supabase, userId: userData.user.id }
}

function normalizeStoragePath(value: unknown, extension: '.pdf' | '.xlsx' | '.json') {
  if (typeof value !== 'string') throw new HttpError(400, `A ${extension} storage path is required.`)
  const path = value.trim().replace(/^\/+/, '')
  const segments = path.split('/')
  if (
    !path ||
    path.length > 500 ||
    path.includes('\\') ||
    segments.some((segment) => !segment || segment === '.' || segment === '..') ||
    !path.toLowerCase().endsWith(extension)
  ) {
    throw new HttpError(400, `The storage path must be a valid ${extension} file path.`)
  }
  return path
}

function defaultReportPath(outputPath: string) {
  return outputPath.replace(/\.pdf$/i, '-accessibility-report.xlsx')
}

function defaultCheckerReportPath(sourcePath: string) {
  return sourcePath.replace(/\.pdf$/i, '-accessibility-check.json')
}

function defaultBackupPath(sourcePath: string) {
  return sourcePath.replace(/\.pdf$/i, '-pre-auto-repair.pdf')
}

function storageFileSizeLimit(path: string) {
  return path.startsWith('zoning/') ? ZONING_MAX_STORAGE_FILE_SIZE : STANDARD_MAX_STORAGE_FILE_SIZE
}

function storageFileSizeLimitMB(path: string) {
  return storageFileSizeLimit(path) / (1024 * 1024)
}

const zoningDocumentKeys = new Set([
  'zoning-ordinance',
  'comprehensive-plan',
  'zoning-permit-application',
  'variance-application',
  'rezoning-application',
  'special-use-application',
])

function validateLegacyZoningPdfUrl(value: unknown) {
  if (typeof value !== 'string') throw new HttpError(400, 'This zoning record does not have an external PDF link.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new HttpError(400, 'The zoning PDF link is invalid.')
  }
  if (url.protocol !== 'https:' || !['leecova.com', 'www.leecova.com'].includes(url.hostname) || !url.pathname.startsWith('/_files/ugd/') || !url.pathname.toLowerCase().endsWith('.pdf')) {
    throw new HttpError(400, 'Only official Lee County legacy PDF links can be imported automatically. Upload this PDF from the editor instead.')
  }
  return url
}

async function importExternalZoningPdf(body: ImportExternalZoningRequest, supabase: SupabaseClient, userId: string) {
  const documentKey = typeof body.documentKey === 'string' ? body.documentKey.trim() : ''
  if (!zoningDocumentKeys.has(documentKey)) throw new HttpError(400, 'The zoning document key is invalid.')

  const { data: document, error: documentError } = await supabase
    .from('zoning_documents')
    .select('document_key,title,external_url,storage_path')
    .eq('document_key', documentKey)
    .maybeSingle()
  if (documentError || !document) throw new HttpError(404, 'The zoning PDF record could not be found.', documentError?.message)
  if (document.storage_path) return { status: 'done', storagePath: document.storage_path, imported: false }

  const sourceUrl = validateLegacyZoningPdfUrl(document.external_url)
  const response = await fetch(sourceUrl, {
    redirect: 'follow',
    headers: { Accept: 'application/pdf' },
  })
  if (!response.ok) throw new HttpError(502, `The official zoning PDF could not be downloaded (${response.status}).`)
  const finalUrl = new URL(response.url)
  if (finalUrl.protocol !== 'https:' || !(['leecova.com', 'www.leecova.com'].includes(finalUrl.hostname) || finalUrl.hostname.endsWith('.filesusr.com'))) {
    throw new HttpError(502, 'The official zoning PDF redirected to an unexpected website.')
  }
  const contentLength = Number(response.headers.get('content-length')) || 0
  if (contentLength > ZONING_MAX_STORAGE_FILE_SIZE) throw new HttpError(413, 'The zoning PDF exceeds the 50 MB storage limit.')

  const sourceBytes = new Uint8Array(await response.arrayBuffer())
  if (!sourceBytes.length || sourceBytes.length > ZONING_MAX_STORAGE_FILE_SIZE) throw new HttpError(413, 'The zoning PDF is empty or exceeds the 50 MB storage limit.')
  const signature = String.fromCharCode(...sourceBytes.slice(0, 5))
  if (signature !== '%PDF-') throw new HttpError(422, 'The official zoning link did not return a valid PDF.')

  const fileName = `${documentKey}.pdf`
  const storagePath = `zoning/${documentKey}/${crypto.randomUUID()}-${fileName}`
  const pdfBuffer = new ArrayBuffer(sourceBytes.byteLength)
  new Uint8Array(pdfBuffer).set(sourceBytes)
  const pdf = new Blob([pdfBuffer], { type: 'application/pdf' })
  const { error: uploadError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .upload(storagePath, pdf, { contentType: 'application/pdf', upsert: false })
  if (uploadError) throw new HttpError(502, 'The zoning PDF could not be saved to county storage.', uploadError.message)

  const { error: updateError } = await supabase.from('zoning_documents').update({
    storage_path: storagePath,
    file_name: fileName,
    mime_type: 'application/pdf',
    file_size: pdf.size,
    updated_by: userId,
  }).eq('document_key', documentKey)
  if (updateError) {
    await supabase.storage.from(DOCUMENT_BUCKET).remove([storagePath])
    throw new HttpError(502, 'The imported zoning PDF record could not be updated.', updateError.message)
  }

  return { status: 'done', storagePath, fileName, fileSize: pdf.size, imported: true }
}

function normalizeDocumentTitle(value: unknown) {
  if (typeof value !== 'string') return undefined
  const title = value.trim().replace(/\s+/g, ' ')
  if (!title) return undefined
  if (title.length > 500) throw new HttpError(400, 'The PDF document title must be 500 characters or fewer.')
  return title
}

function normalizeDocumentLanguage(value: unknown) {
  const language = typeof value === 'string' && value.trim() ? value.trim() : 'en-US'
  if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(language)) throw new HttpError(400, 'The PDF document language is invalid.')
  return language
}

function validatePollingUrl(value: unknown, operation: 'autotag' | 'accessibilitychecker') {
  if (typeof value !== 'string') throw new HttpError(400, 'An Adobe polling URL is required.')

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new HttpError(400, 'The Adobe polling URL is invalid.')
  }

  const allowedHost = url.hostname === 'pdf-services.adobe.io' || /^pdf-services-(ue1|ew1)\.adobe\.io$/.test(url.hostname)
  if (url.protocol !== 'https:' || !allowedHost || !url.pathname.includes(`/operation/${operation}/`)) {
    throw new HttpError(400, `The Adobe polling URL is not a valid ${operation} API URL.`)
  }
  return url.href
}

async function readResponseBody(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text.slice(0, 1000)
  }
}

function remoteErrorSummary(details: unknown) {
  if (typeof details === 'string') return details.replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!details || typeof details !== 'object') return ''
  const record = details as Record<string, unknown>
  const nestedError = record.error && typeof record.error === 'object' ? record.error as Record<string, unknown> : null
  const code = nestedError?.code || record.code || record.error_code || record.type
  const message = nestedError?.message || record.message || record.error_description || (typeof record.error === 'string' ? record.error : '')
  return [code, message]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => String(value).replace(/\s+/g, ' ').trim())
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(': ')
    .slice(0, 500)
}

async function assertResponse(response: Response, message: string) {
  if (response.ok) return response
  const details = await readResponseBody(response)
  const remoteMessage = remoteErrorSummary(details)
  const statusMessage = remoteMessage ? ` Adobe returned ${remoteMessage}.` : ` Adobe returned HTTP ${response.status}.`
  throw new HttpError(response.status >= 500 ? 502 : response.status, `${message}${statusMessage}`, details)
}

async function getAdobeAccessToken() {
  const body = new URLSearchParams({
    client_id: requireEnvironment('ADOBE_PDF_SERVICES_CLIENT_ID'),
    client_secret: requireEnvironment('ADOBE_PDF_SERVICES_CLIENT_SECRET'),
  })
  const response = await fetch(`${ADOBE_API_ORIGIN}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  await assertResponse(response, 'Adobe authentication failed.')
  const data = await response.json() as { access_token?: string }
  if (!data.access_token) throw new HttpError(502, 'Adobe did not return an access token.')
  return data.access_token
}

function adobeHeaders(accessToken: string) {
  return {
    'Authorization': `Bearer ${accessToken}`,
    'x-api-key': requireEnvironment('ADOBE_PDF_SERVICES_CLIENT_ID'),
  }
}

async function uploadPDFToAdobe(sourcePDF: Blob, accessToken: string) {
  const headers = adobeHeaders(accessToken)
  let assetResponse: Response | undefined
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assetResponse = await fetch(`${ADOBE_API_ORIGIN}/assets`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaType: 'application/pdf' }),
    })
    if (assetResponse.ok || ![429, 500, 502, 503, 504].includes(assetResponse.status) || attempt === 2) break
    const retryAfter = Math.max(1, Math.min(Number(assetResponse.headers.get('retry-after')) || 2 ** attempt, 10))
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000))
  }
  if (!assetResponse) throw new HttpError(502, 'Adobe could not create an upload location. No response was received.')
  await assertResponse(assetResponse, 'Adobe could not create an upload location.')
  const asset = await assetResponse.json() as { assetID?: string, uploadUri?: string }
  if (!asset.assetID || !asset.uploadUri) throw new HttpError(502, 'Adobe returned an incomplete upload location.')

  const uploadResponse = await fetch(asset.uploadUri, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: sourcePDF,
  })
  await assertResponse(uploadResponse, 'The PDF could not be uploaded to Adobe.')
  return asset.assetID
}

async function startJob(body: StartRequest, supabase: SupabaseClient) {
  const sourcePath = normalizeStoragePath(body.sourcePath, '.pdf')
  const outputPath = normalizeStoragePath(body.outputPath || sourcePath, '.pdf')
  const documentTitle = normalizeDocumentTitle(body.documentTitle)
  const language = normalizeDocumentLanguage(body.language)
  const generateReport = body.generateReport !== false
  const reportPath = generateReport
    ? normalizeStoragePath(body.reportPath || defaultReportPath(outputPath), '.xlsx')
    : undefined

  const { data: sourcePDF, error: downloadError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .download(sourcePath)
  if (downloadError || !sourcePDF) throw new HttpError(404, 'The source PDF could not be read from Supabase Storage.', downloadError?.message)
  if (!sourcePDF.size) throw new HttpError(400, 'The source PDF is empty.')
  if (sourcePDF.size > 100 * 1024 * 1024) throw new HttpError(413, 'Adobe Auto-Tag supports PDFs up to 100 MB.')

  const originalPath = outputPath === sourcePath
    ? normalizeStoragePath(defaultBackupPath(sourcePath), '.pdf')
    : sourcePath
  if (originalPath !== sourcePath) {
    const { error: backupError } = await supabase.storage
      .from(DOCUMENT_BUCKET)
      .upload(originalPath, sourcePDF, { contentType: 'application/pdf', upsert: true })
    if (backupError) throw new HttpError(502, 'A private backup could not be saved before auto-repair.', backupError.message)
  }

  const accessToken = await getAdobeAccessToken()
  const headers = adobeHeaders(accessToken)
  const assetID = await uploadPDFToAdobe(sourcePDF, accessToken)

  const jobResponse = await fetch(`${ADOBE_API_ORIGIN}/operation/autotag`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assetID,
      generateReport,
      shiftHeadings: body.shiftHeadings === true,
    }),
  })
  await assertResponse(jobResponse, 'Adobe could not start the auto-tag job.')
  const pollingLocation = jobResponse.headers.get('location')
  if (!pollingLocation) throw new HttpError(502, 'Adobe did not return a job polling URL.')

  return {
    status: 'submitted',
    pollingUrl: validatePollingUrl(new URL(pollingLocation, ADOBE_API_ORIGIN).href, 'autotag'),
    sourcePath,
    outputPath,
    originalPath,
    documentTitle,
    language,
    reportPath,
    generateReport,
  }
}

async function downloadAdobeAsset(asset: AdobeAsset | undefined, label: string) {
  if (!asset?.downloadUri) throw new HttpError(502, `Adobe did not return the ${label} download URL.`)
  const response = await fetch(asset.downloadUri)
  await assertResponse(response, `The ${label} could not be downloaded from Adobe.`)
  return await response.blob()
}

async function updateDocumentMetadata(supabase: SupabaseClient, userId: string, outputPath: string, fileSize: number) {
  const updates = await Promise.all([
    supabase.from('county_documents').update({ file_size: fileSize, mime_type: 'application/pdf' }).eq('storage_path', outputPath),
    supabase.from('public_notices').update({ attachment_size: fileSize, attachment_mime_type: 'application/pdf', updated_by: userId }).eq('attachment_path', outputPath),
    supabase.from('meeting_documents').update({ file_size: fileSize, mime_type: 'application/pdf', uploaded_by: userId }).eq('storage_path', outputPath),
    supabase.from('zoning_documents').update({ file_size: fileSize, mime_type: 'application/pdf', updated_by: userId }).eq('storage_path', outputPath),
  ])
  return updates.flatMap((result) => result.error ? [result.error.message] : [])
}

async function applySafeAccessibilityRepairs(sourcePDF: Blob, documentTitle: string | undefined, language: string) {
  let pdfDocument: PDFDocument
  try {
    pdfDocument = await PDFDocument.load(await sourcePDF.arrayBuffer(), { updateMetadata: false })
  } catch (error) {
    throw new HttpError(422, 'The tagged PDF could not be opened for automatic metadata repair.', error instanceof Error ? error.message : error)
  }

  const repairs: string[] = []
  if (documentTitle) {
    pdfDocument.setTitle(documentTitle, { showInWindowTitleBar: true })
    repairs.push(`Set the document title to “${documentTitle}” and configured PDF readers to show it in the title bar.`)
  }

  pdfDocument.setLanguage(language)
  repairs.push(`Set the document’s primary language to ${language}.`)

  const pages = pdfDocument.getPages()
  for (const page of pages) page.node.set(PDFName.of('Tabs'), PDFName.of('S'))
  repairs.push(`Set tab order to follow the document structure on ${pages.length} page${pages.length === 1 ? '' : 's'}.`)

  let repairedBytes: Uint8Array
  try {
    repairedBytes = await pdfDocument.save()
  } catch (error) {
    throw new HttpError(422, 'The automatic metadata repairs could not be saved.', error instanceof Error ? error.message : error)
  }

  const repairedBuffer = new ArrayBuffer(repairedBytes.byteLength)
  new Uint8Array(repairedBuffer).set(repairedBytes)
  return {
    pdf: new Blob([repairedBuffer], { type: 'application/pdf' }),
    repairs,
  }
}

async function checkJob(body: StatusRequest, supabase: SupabaseClient, userId: string) {
  const pollingUrl = validatePollingUrl(body.pollingUrl, 'autotag')
  const outputPath = normalizeStoragePath(body.outputPath, '.pdf')
  const originalPath = normalizeStoragePath(body.originalPath || outputPath, '.pdf')
  const documentTitle = normalizeDocumentTitle(body.documentTitle)
  const language = normalizeDocumentLanguage(body.language)
  const generateReport = body.generateReport !== false
  const reportPath = generateReport
    ? normalizeStoragePath(body.reportPath || defaultReportPath(outputPath), '.xlsx')
    : undefined
  const accessToken = await getAdobeAccessToken()
  const statusResponse = await fetch(pollingUrl, { headers: adobeHeaders(accessToken) })
  await assertResponse(statusResponse, 'Adobe job status could not be retrieved.')
  const job = await statusResponse.json() as {
    status?: string
    error?: { code?: string, message?: string, status?: number }
    'tagged-pdf'?: AdobeAsset
    report?: AdobeAsset
  }

  if (job.status === 'failed') {
    throw new HttpError(job.error?.status || 422, job.error?.message || 'Adobe could not auto-tag this PDF.', job.error)
  }
  if (job.status !== 'done') {
    const retryAfter = Number(statusResponse.headers.get('retry-after')) || 3
    return { status: 'in progress', retryAfter: Math.max(1, Math.min(retryAfter, 15)) }
  }

  const taggedPDF = await downloadAdobeAsset(job['tagged-pdf'], 'tagged PDF')
  const repaired = await applySafeAccessibilityRepairs(taggedPDF, documentTitle, language)
  const outputFileSizeLimit = storageFileSizeLimit(outputPath)
  if (!repaired.pdf.size || repaired.pdf.size > outputFileSizeLimit) {
    throw new HttpError(413, `The repaired PDF exceeds the ${storageFileSizeLimitMB(outputPath)} MB storage limit.`)
  }

  const { error: outputError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .upload(outputPath, repaired.pdf, { contentType: 'application/pdf', upsert: true })
  if (outputError) throw new HttpError(502, 'The repaired PDF could not be saved to Supabase Storage.', outputError.message)

  let reportSize: number | undefined
  let reportSignedUrl: string | undefined
  if (generateReport && reportPath) {
    const report = await downloadAdobeAsset(job.report, 'accessibility report')
    reportSize = report.size
    const { error: reportError } = await supabase.storage
      .from(DOCUMENT_BUCKET)
      .upload(reportPath, report, {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        upsert: true,
      })
    if (reportError) throw new HttpError(502, 'The accessibility report could not be saved to Supabase Storage.', reportError.message)
    const { data: signedReport } = await supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(reportPath, 3600)
    reportSignedUrl = signedReport?.signedUrl
  }

  const metadataWarnings = await updateDocumentMetadata(supabase, userId, outputPath, repaired.pdf.size)
  const [originalSignedUrlResult, repairedSignedUrlResult] = await Promise.all([
    supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(originalPath, 3600),
    supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(outputPath, 3600),
  ])
  return {
    status: 'done',
    outputPath,
    outputSize: repaired.pdf.size,
    originalPath,
    originalSignedUrl: originalSignedUrlResult.data?.signedUrl,
    repairedSignedUrl: repairedSignedUrlResult.data?.signedUrl,
    automaticRepairs: [
      'Adobe rebuilt the accessibility tag structure and analyzed the document’s reading order.',
      'Adobe processed scanned pages with English OCR when scanned content was detected.',
      ...repaired.repairs,
    ],
    reportPath,
    reportSize,
    reportSignedUrl,
    metadataWarnings,
  }
}

async function restoreBackup(body: RestoreBackupRequest, supabase: SupabaseClient, userId: string) {
  const backupPath = normalizeStoragePath(body.backupPath, '.pdf')
  const outputPath = normalizeStoragePath(body.outputPath, '.pdf')
  if (backupPath === outputPath) throw new HttpError(400, 'The backup and destination paths must be different.')

  const { data: backupPDF, error: downloadError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .download(backupPath)
  if (downloadError || !backupPDF) throw new HttpError(404, 'The original PDF backup could not be read.', downloadError?.message)
  if (!backupPDF.size || backupPDF.size > storageFileSizeLimit(outputPath)) {
    throw new HttpError(413, `The original PDF backup is invalid or exceeds the ${storageFileSizeLimitMB(outputPath)} MB storage limit.`)
  }

  const { error: restoreError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .upload(outputPath, backupPDF, { contentType: 'application/pdf', upsert: true })
  if (restoreError) throw new HttpError(502, 'The original PDF could not be restored.', restoreError.message)

  const metadataWarnings = await updateDocumentMetadata(supabase, userId, outputPath, backupPDF.size)
  return { status: 'done', outputPath, outputSize: backupPDF.size, metadataWarnings }
}

async function startCheckerJob(body: CheckerStartRequest, supabase: SupabaseClient) {
  const sourcePath = normalizeStoragePath(body.sourcePath, '.pdf')
  const reportPath = normalizeStoragePath(body.reportPath || defaultCheckerReportPath(sourcePath), '.json')
  const { data: sourcePDF, error: downloadError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .download(sourcePath)
  if (downloadError || !sourcePDF) throw new HttpError(404, 'The tagged PDF could not be read for its accessibility check.', downloadError?.message)
  if (!sourcePDF.size) throw new HttpError(400, 'The tagged PDF is empty.')
  if (sourcePDF.size > 100 * 1024 * 1024) throw new HttpError(413, 'Adobe Accessibility Checker supports PDFs up to 100 MB.')

  const accessToken = await getAdobeAccessToken()
  const assetID = await uploadPDFToAdobe(sourcePDF, accessToken)
  const jobResponse = await fetch(`${ADOBE_API_ORIGIN}/operation/accessibilitychecker`, {
    method: 'POST',
    headers: { ...adobeHeaders(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetID }),
  })
  await assertResponse(jobResponse, 'Adobe could not start the accessibility check.')
  const pollingLocation = jobResponse.headers.get('location')
  if (!pollingLocation) throw new HttpError(502, 'Adobe did not return an accessibility checker polling URL.')

  return {
    status: 'submitted',
    pollingUrl: validatePollingUrl(new URL(pollingLocation, ADOBE_API_ORIGIN).href, 'accessibilitychecker'),
    sourcePath,
    reportPath,
  }
}

function checkerSummary(report: Record<string, unknown>) {
  const summary = report.Summary && typeof report.Summary === 'object'
    ? report.Summary as Record<string, unknown>
    : {}
  const count = (key: string) => Number.isFinite(Number(summary[key])) ? Number(summary[key]) : 0
  return {
    description: typeof summary.Description === 'string' ? summary.Description : '',
    passed: count('Passed'),
    failed: count('Failed'),
    needsManualCheck: count('Needs manual check'),
    passedManually: count('Passed manually'),
    failedManually: count('Failed manually'),
    skipped: count('Skipped'),
  }
}

function checkerSections(report: Record<string, unknown>) {
  const detailedReport = report['Detailed Report'] && typeof report['Detailed Report'] === 'object'
    ? report['Detailed Report'] as Record<string, unknown>
    : {}

  return Object.entries(detailedReport).flatMap(([category, value]) => {
    if (!Array.isArray(value)) return []
    const rules = value.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const rule = item as Record<string, unknown>
      return [{
        name: typeof rule.Rule === 'string' ? rule.Rule : 'Accessibility rule',
        status: typeof rule.Status === 'string' ? rule.Status : 'Unknown',
        description: typeof rule.Description === 'string' ? rule.Description : '',
      }]
    })
    return rules.length ? [{ category, rules }] : []
  })
}

async function checkCheckerJob(body: CheckerStatusRequest, supabase: SupabaseClient) {
  const pollingUrl = validatePollingUrl(body.pollingUrl, 'accessibilitychecker')
  const sourcePath = normalizeStoragePath(body.sourcePath, '.pdf')
  const reportPath = normalizeStoragePath(body.reportPath || defaultCheckerReportPath(sourcePath), '.json')
  const accessToken = await getAdobeAccessToken()
  const statusResponse = await fetch(pollingUrl, { headers: adobeHeaders(accessToken) })
  await assertResponse(statusResponse, 'Adobe accessibility check status could not be retrieved.')
  const job = await statusResponse.json() as {
    status?: string
    error?: { code?: string, message?: string, status?: number }
    report?: AdobeAsset
  }

  if (job.status === 'failed') {
    throw new HttpError(job.error?.status || 422, job.error?.message || 'Adobe could not check this PDF.', job.error)
  }
  if (job.status !== 'done') {
    const retryAfter = Number(statusResponse.headers.get('retry-after')) || 3
    return { status: 'in progress', retryAfter: Math.max(1, Math.min(retryAfter, 15)) }
  }

  const reportBlob = await downloadAdobeAsset(job.report, 'accessibility checker report')
  if (!reportBlob.size || reportBlob.size > storageFileSizeLimit(reportPath)) {
    throw new HttpError(413, 'The accessibility checker report exceeds the Supabase Storage limit.')
  }

  let report: Record<string, unknown>
  const reportText = await reportBlob.text()
  try {
    report = JSON.parse(reportText) as Record<string, unknown>
  } catch {
    throw new HttpError(502, 'Adobe returned an invalid accessibility checker report.')
  }

  const { error: reportError } = await supabase.storage
    .from(DOCUMENT_BUCKET)
    .upload(reportPath, new Blob([reportText], { type: 'text/plain' }), { contentType: 'text/plain', upsert: true })
  if (reportError) throw new HttpError(502, 'The accessibility checker report could not be saved to Supabase Storage.', reportError.message)
  const { data: signedReport } = await supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(reportPath, 3600)

  return {
    status: 'done',
    sourcePath,
    reportPath,
    reportSize: reportBlob.size,
    reportSignedUrl: signedReport?.signedUrl,
    summary: checkerSummary(report),
    sections: checkerSections(report),
  }
}

async function handler(request: Request) {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    const { supabase, userId } = await getAdminClient(request)
    let body: FunctionRequest
    try {
      body = await request.json()
    } catch {
      throw new HttpError(400, 'A JSON request body is required.')
    }

    if (body.action === 'start') return jsonResponse(await startJob(body, supabase))
    if (body.action === 'status') return jsonResponse(await checkJob(body, supabase, userId))
    if (body.action === 'checker-start') return jsonResponse(await startCheckerJob(body, supabase))
    if (body.action === 'checker-status') return jsonResponse(await checkCheckerJob(body, supabase))
    if (body.action === 'restore-backup') return jsonResponse(await restoreBackup(body, supabase, userId))
    if (body.action === 'import-external-zoning') return jsonResponse(await importExternalZoningPdf(body, supabase, userId))
    throw new HttpError(400, 'Unsupported Adobe accessibility action.')
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error instanceof Error ? error.message : 'Unexpected auto-tagging error.'
    const details = error instanceof HttpError ? error.details : undefined
    console.error('Adobe auto-tag error', { status, message, details })
    return jsonResponse({ error: message, details }, status)
  }
}

Deno.serve(handler)
