import * as pdf from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdf.GlobalWorkerOptions.workerSrc = pdfWorker
export const getDocument = pdf.getDocument
