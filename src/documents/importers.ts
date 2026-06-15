import type { LibraryItem, NormalizedDocument, SourceFileRecord, TtsPreferences } from '../core/types'
import { db } from '../storage/db'
import { createId } from '../utils/id'
import { parseDocxFile } from '../parsers/docxParser'
import { parseEpubFile } from '../parsers/epubParser'
import { parsePdfFile } from '../parsers/pdfParser'
import { parseMarkdownOrHtml } from '../parsers/textLikeParser'
import { parseTxtFile } from '../parsers/txtParser'

function supportsFile(file: File): boolean {
  const lowerName = file.name.toLowerCase()
  return (
    file.type === 'text/plain' ||
    file.type === 'application/pdf' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.type === 'application/epub+zip' ||
    file.type === 'text/markdown' ||
    file.type === 'text/html' ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.pdf') ||
    lowerName.endsWith('.docx') ||
    lowerName.endsWith('.epub') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm')
  )
}

export async function importDocument(file: File, tts: TtsPreferences): Promise<LibraryItem> {
  if (!supportsFile(file)) {
    throw new Error('Unsupported file type. Try TXT, PDF, DOCX, EPUB, Markdown, or HTML.')
  }

  let parsed: NormalizedDocument
  const lowerName = file.name.toLowerCase()

  if (file.type === 'text/plain' || lowerName.endsWith('.txt')) {
    parsed = await parseTxtFile(file)
  } else if (file.type === 'application/pdf' || lowerName.endsWith('.pdf')) {
    parsed = await parsePdfFile(file)
  } else if (
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    parsed = await parseDocxFile(file)
  } else if (file.type === 'application/epub+zip' || lowerName.endsWith('.epub')) {
    parsed = await parseEpubFile(file)
  } else {
    parsed = await parseMarkdownOrHtml(file)
  }

  const sourceFile: SourceFileRecord = {
    id: createId('source'),
    documentId: parsed.id,
    fileName: file.name,
    mimeType: file.type || parsed.mimeType,
    data: file,
    createdAt: new Date().toISOString(),
  }

  const withSource: NormalizedDocument = {
    ...parsed,
    sourceFileId: sourceFile.id,
    updatedAt: new Date().toISOString(),
  }

  await Promise.all([db.documents.put(withSource), db.sourceFiles.put(sourceFile)])

  const now = new Date().toISOString()
  const firstBlockId = withSource.blocks[0]?.id ?? null

  const item: LibraryItem = {
    id: createId('item_local'),
    type: 'local_file',
    provider: 'local',
    name: withSource.title,
    mimeType: withSource.mimeType,
    localDocumentId: withSource.id,
    displayPath: `Local Files/${withSource.title}`,
    tags: [],
    reading: {
      status: firstBlockId ? 'in_progress' : 'not_started',
      progressType: 'block_id',
      currentBlockId: firstBlockId,
      currentOffset: 0,
      currentChapter: withSource.blocks[0]?.chapterTitle ?? null,
      currentPage: withSource.blocks[0]?.pageNumber ?? null,
      lastOpenedAt: now,
    },
    tts,
    createdAt: now,
    updatedAt: now,
  }

  await db.libraryItems.put(item)
  return item
}
