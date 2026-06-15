import type { NormalizedBlock, NormalizedDocument } from '../core/types'
import { createId } from '../utils/id'

const PDF_MIME = 'application/pdf'

export async function parsePdfFile(file: File): Promise<NormalizedDocument> {
  const pdfjs = await import('pdfjs-dist')
  const workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

  const bytes = await file.arrayBuffer()
  const document = await pdfjs.getDocument({ data: bytes }).promise

  const blocks: NormalizedBlock[] = []

  for (let pageIndex = 1; pageIndex <= document.numPages; pageIndex += 1) {
    const page = await document.getPage(pageIndex)
    const textContent = await page.getTextContent()
    const text = textContent.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (text.length > 0) {
      blocks.push({
        id: createId('block'),
        text,
        pageNumber: pageIndex,
      })
    }
  }

  if (blocks.length === 0) {
    throw new Error('No embedded text was found in this PDF. Try OCR mode for scanned pages.')
  }

  const now = new Date().toISOString()
  return {
    id: createId('doc'),
    title: file.name,
    mimeType: file.type || PDF_MIME,
    sourceType: 'pdf',
    blocks,
    createdAt: now,
    updatedAt: now,
  }
}
