const assets = new URL('/vendor-ocr/', window.location.origin)

async function fetchOriginal(path, expectedDigest) {
 const response = await fetch(path, { redirect: 'error' })
 if (!response.ok) throw new Error('The original PDF is unavailable.')
 const data = await response.arrayBuffer()
 const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
 const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
 if (hex !== expectedDigest) throw new Error('The original PDF fingerprint differs from the review source.')
 return new Uint8Array(data)
}

async function loadPdf(path, digest) {
 const [pdfjs, data] = await Promise.all([import('/vendor-ocr/pdf.min.mjs'), fetchOriginal(path, digest)])
 pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', assets).href
 return pdfjs.getDocument({
  data,
  wasmUrl: assets.href,
  isEvalSupported: false,
  enableXfa: false,
  disableFontFace: true,
  maxImageSize: 24_000_000,
 })
}

async function renderPage(pdf, number, canvas) {
 const page = await pdf.getPage(number)
 try {
  const size = page.getViewport({ scale: 1 })
  const scale = Math.min(3, 2300 / Math.max(size.width, size.height), Math.sqrt(3_000_000 / (size.width * size.height)))
  const viewport = page.getViewport({ scale })
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvas, viewport, annotationMode: 0 }).promise
 } finally {
  page.cleanup()
 }
}

async function prepareReview(button, status) {
 button.disabled = true
 status.textContent = 'Checking the original PDF…'
 let task, worker
 try {
  const route = button.dataset.vendorOcr
  const source = await fetch(route, { redirect: 'error' })
  const description = await source.json()
  if (!source.ok) throw new Error(description.error)
  const { document_sha256, page_count, unreadable_pages } = description
  if (!unreadable_pages.length) {
   status.textContent = 'Every page has searchable text. Use Prepare cited review.'
   return
  }

  status.textContent = 'Loading the on-device English OCR engine…'
  task = await loadPdf(button.dataset.original, document_sha256)
  const pdf = await task.promise
  if (pdf.numPages !== page_count) throw new Error('The original PDF page count differs from the review source.')
  const { default: tesseract } = await import('/vendor-ocr/tesseract.esm.min.js')
  worker = await new Promise((resolve, reject) => {
   tesseract.createWorker('eng', tesseract.OEM.LSTM_ONLY, {
    workerPath: new URL('worker.min.js', assets).href,
    corePath: new URL('tesseract-core-lstm.wasm.js', assets).href,
    langPath: assets.href,
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: () => reject(new Error('The on-device OCR engine could not start.')),
   }).then(resolve, reject)
  })
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO })
  const canvas = document.createElement('canvas')
  const pages = Array(page_count).fill('')
  for (const number of unreadable_pages) {
   status.textContent = `Recognizing original page ${number} of ${page_count}…`
   try { await renderPage(pdf, number, canvas) }
   catch { continue }
   const { data } = await worker.recognize(canvas)
   if (data.confidence >= 75 && /[a-z]{2}/i.test(data.text)) pages[number - 1] = data.text.trim()
  }

  status.textContent = 'Saving the proposal for review…'
  const saved = await fetch(route, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   redirect: 'error',
   body: JSON.stringify({ document_sha256, pages }),
  })
  const result = await saved.json()
  if (!saved.ok) throw new Error(result.error)
  window.location.assign(result.location)
 } catch (error) {
  status.textContent = 'Could not prepare the OCR review. ' + (error instanceof Error ? error.message : 'Try again.')
 } finally {
  button.disabled = false
  await Promise.allSettled([worker?.terminate(), task?.destroy()])
 }
}

async function showOriginal(canvas, status) {
 let task
 try {
  task = await loadPdf(canvas.dataset.original, canvas.dataset.sha256)
  await renderPage(await task.promise, Number(canvas.dataset.vendorPdfPage), canvas)
  canvas.hidden = false
  status.textContent = ''
 } catch {
  status.textContent = 'Could not display this page. Download the original PDF to inspect it.'
 } finally {
  await task?.destroy()
 }
}

const status = document.querySelector('[data-ocr-status]')
const button = document.querySelector('[data-vendor-ocr]')
const originalPage = document.querySelector('[data-vendor-pdf-page]')
if (button) {
 button.addEventListener('click', () => prepareReview(button, status))
 button.disabled = false
}
if (originalPage) void showOriginal(originalPage, status)
