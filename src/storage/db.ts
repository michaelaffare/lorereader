import Dexie, { type EntityTable } from 'dexie'
import type { AppSettings, Checkpoint, LibraryItem, NormalizedDocument, SourceFileRecord } from '../core/types'

export class LoreReaderDB extends Dexie {
  documents!: EntityTable<NormalizedDocument, 'id'>
  libraryItems!: EntityTable<LibraryItem, 'id'>
  checkpoints!: EntityTable<Checkpoint, 'checkpointId'>
  settings!: EntityTable<AppSettings, 'id'>
  sourceFiles!: EntityTable<SourceFileRecord, 'id'>

  constructor() {
    super('loreReaderDB')
    this.version(1).stores({
      documents: '&id, title, sourceType, updatedAt',
      libraryItems: '&id, provider, type, localDocumentId, updatedAt',
      checkpoints: '&checkpointId, libraryItemId, documentId, updatedAt',
      settings: '&id',
    })

    this.version(2).stores({
      documents: '&id, title, sourceType, updatedAt',
      libraryItems: '&id, provider, type, localDocumentId, updatedAt',
      checkpoints: '&checkpointId, libraryItemId, documentId, updatedAt',
      settings: '&id',
      sourceFiles: '&id, documentId, createdAt',
    })
  }
}

export const db = new LoreReaderDB()
