import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const packageFile = (name, path) => join(dirname(require.resolve(name + '/package.json')), path)

// Pin the files actually shipped to the browser. The OCR engine, model and
// PDF renderer are served by Evidence from the same origin as the review.
export const vendorOcrAssets = {
 'vendor-ocr/pdf.min.mjs': packageFile('pdfjs-dist', 'build/pdf.min.mjs'),
 'vendor-ocr/pdf.worker.min.mjs': packageFile('pdfjs-dist', 'build/pdf.worker.min.mjs'),
 'vendor-ocr/jbig2.wasm': packageFile('pdfjs-dist', 'wasm/jbig2.wasm'),
 'vendor-ocr/openjpeg.wasm': packageFile('pdfjs-dist', 'wasm/openjpeg.wasm'),
 'vendor-ocr/qcms_bg.wasm': packageFile('pdfjs-dist', 'wasm/qcms_bg.wasm'),
 'vendor-ocr/tesseract.esm.min.js': packageFile('tesseract.js', 'dist/tesseract.esm.min.js'),
 'vendor-ocr/worker.min.js': packageFile('tesseract.js', 'dist/worker.min.js'),
 'vendor-ocr/tesseract-core-lstm.wasm.js': packageFile('tesseract.js-core', 'tesseract-core-lstm.wasm.js'),
 'vendor-ocr/eng.traineddata.gz': packageFile('@tesseract.js-data/eng', '4.0.0_best_int/eng.traineddata.gz'),
 'vendor-ocr/licenses/pdfjs.txt': packageFile('pdfjs-dist', 'LICENSE'),
 'vendor-ocr/licenses/pdfjs-jbig2.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_PDFJS_JBIG2'),
 'vendor-ocr/licenses/jbig2.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_JBIG2'),
 'vendor-ocr/licenses/pdfjs-openjpeg.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_PDFJS_OPENJPEG'),
 'vendor-ocr/licenses/openjpeg.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_OPENJPEG'),
 'vendor-ocr/licenses/pdfjs-qcms.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_PDFJS_QCMS'),
 'vendor-ocr/licenses/qcms.txt': packageFile('pdfjs-dist', 'wasm/LICENSE_QCMS'),
 'vendor-ocr/licenses/tesseract.txt': packageFile('tesseract.js', 'LICENSE.md'),
 'vendor-ocr/licenses/tesseract-worker.txt': packageFile('tesseract.js', 'dist/worker.min.js.LICENSE.txt'),
 'vendor-ocr/licenses/tesseract-core.txt': packageFile('tesseract.js-core', 'LICENSE'),
}

export function vendorOcrContentType(path) {
 if (path.endsWith('.wasm')) return 'application/wasm'
 if (path.endsWith('.gz')) return 'application/gzip'
 if (path.endsWith('.txt')) return 'text/plain'
 return 'text/javascript'
}
