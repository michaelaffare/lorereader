import JSZip from 'jszip'
import type { NormalizedBlock, NormalizedDocument } from '../core/types'
import { createId } from '../utils/id'

const EPUB_MIME = 'application/epub+zip'

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function parseEpubFile(file: File): Promise<NormalizedDocument> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const contentFiles = Object.keys(zip.files)
    .filter((name) => name.endsWith('.xhtml') || name.endsWith('.html') || name.endsWith('.htm'))
    .sort((a, b) => a.localeCompare(b))

  const blocks: NormalizedBlock[] = []

  for (const name of contentFiles) {
    const entry = zip.file(name)
    if (!entry) {
      continue
    }
    const raw = await entry.async('text')
    const cleaned = stripHtmlTags(raw)
    if (cleaned.length === 0) {
      continue
    }

    for (const part of cleaned.split(/\.{1,2}\s+/g)) {
      const text = part.trim()
      if (text.length < 20) {
        continue
      }
      blocks.push({
        id: createId('block'),
        text,
        chapterTitle: name,
      })
    }
  }

  if (blocks.length === 0) {
    throw new Error('EPUB text extraction failed. This EPUB may use unsupported layout or DRM.')
  }

  const now = new Date().toISOString()
  return {
    id: createId('doc'),
    title: file.name,
    mimeType: file.type || EPUB_MIME,
    sourceType: 'epub',
    blocks,
    createdAt: now,
    updatedAt: now,
  }
}
