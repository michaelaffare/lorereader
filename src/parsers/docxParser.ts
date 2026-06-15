import mammoth from 'mammoth'
import type { NormalizedBlock, NormalizedDocument } from '../core/types'
import { createId } from '../utils/id'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export async function parseDocxFile(file: File): Promise<NormalizedDocument> {
  const buffer = await file.arrayBuffer()
  const result = await mammoth.extractRawText({ arrayBuffer: buffer })

  const blocks = result.value
    .split(/\n\s*\n/g)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map<NormalizedBlock>((text) => ({
      id: createId('block'),
      text,
    }))

  const now = new Date().toISOString()
  return {
    id: createId('doc'),
    title: file.name,
    mimeType: file.type || DOCX_MIME,
    sourceType: 'docx',
    blocks,
    createdAt: now,
    updatedAt: now,
  }
}
