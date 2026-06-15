import { useEffect, useMemo, useRef, useState } from 'react'
import mammoth from 'mammoth'
import { ReaderParagraphs } from './components/ReaderParagraphs'
import { SetupGuideModal } from './components/SetupGuideModal'
import type {
  AppSettings,
  Checkpoint,
  LibraryItem,
  NormalizedDocument,
  SourceFileRecord,
  TtsPreferences,
} from './core/types'
import { importDocument } from './documents/importers'
import { buildDriveReferenceItem } from './library/driveReference'
import { checkLocalOcrHealth, requestLocalOcr } from './ocr/localOcr'
import { runBrowserOcr } from './ocr/browserOcr'
import { db } from './storage/db'
import {
  deleteCheckpoint,
  exportManifest,
  getOrCreateSettings,
  importManifest,
  listCheckpoints,
  listLibraryItems,
  saveLibraryItem,
  saveSettings,
  upsertCheckpoint,
  validateManifest,
} from './storage/libraryStore'
import { checkLocalTtsHealth, requestLocalTtsAudio } from './tts/localTts'
import { createId } from './utils/id'

const SPEED_PRESETS = [0.5, 1.0, 1.5, 2.0]
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const acceptedFiles = '.txt,.pdf,.docx,.epub,.md,.markdown,.html,.htm,text/plain,application/pdf'

interface WordHighlightRange {
  blockId: string
  start: number
  end: number
}

function splitToParagraphs(raw: string): string[] {
  return raw
    .split(/\n\s*\n/g)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function parseTags(input: string): string[] {
  return input
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
}

function getSpokenTokenRange(text: string, charIndex: number): { start: number; end: number } | null {
  if (!text) {
    return null
  }

  let start = Math.max(0, Math.min(charIndex, text.length - 1))

  while (start < text.length && /\s/.test(text[start])) {
    start += 1
  }

  if (start >= text.length) {
    return null
  }

  let end = start
  while (end < text.length && !/\s/.test(text[end])) {
    end += 1
  }

  return { start, end }
}

function splitSpeechChunks(text: string, maxLength = 220): Array<{ text: string; start: number }> {
  const chunks: Array<{ text: string; start: number }> = []
  let cursor = 0

  while (cursor < text.length) {
    while (cursor < text.length && /\s/.test(text[cursor])) {
      cursor += 1
    }
    if (cursor >= text.length) {
      break
    }

    let end = Math.min(text.length, cursor + maxLength)
    if (end < text.length) {
      const windowText = text.slice(cursor, end)
      const punctuationBoundary = Math.max(
        windowText.lastIndexOf('. '),
        windowText.lastIndexOf('! '),
        windowText.lastIndexOf('? '),
        windowText.lastIndexOf('; '),
      )

      if (punctuationBoundary >= 80) {
        end = cursor + punctuationBoundary + 1
      } else {
        const spaceBoundary = windowText.lastIndexOf(' ')
        if (spaceBoundary >= 80) {
          end = cursor + spaceBoundary
        }
      }
    }

    const chunkText = text.slice(cursor, end).trim()
    if (chunkText.length > 0) {
      const leadingOffset = text.slice(cursor, end).indexOf(chunkText)
      chunks.push({
        text: chunkText,
        start: cursor + Math.max(0, leadingOffset),
      })
    }

    cursor = Math.max(end, cursor + 1)
  }

  return chunks
}

function sanitizeSpeechText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

async function loadSpeechVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) {
    return []
  }

  const existing = window.speechSynthesis.getVoices()
  if (existing.length > 0) {
    return existing
  }

  return await new Promise<SpeechSynthesisVoice[]>((resolve) => {
    const timer = window.setTimeout(() => {
      window.speechSynthesis.onvoiceschanged = null
      resolve(window.speechSynthesis.getVoices())
    }, timeoutMs)

    window.speechSynthesis.onvoiceschanged = () => {
      window.clearTimeout(timer)
      window.speechSynthesis.onvoiceschanged = null
      resolve(window.speechSynthesis.getVoices())
    }
  })
}

function primeSpeechSynthesis() {
  if (!('speechSynthesis' in window)) {
    return
  }
  const primer = new SpeechSynthesisUtterance(' ')
  primer.volume = 0
  primer.rate = 1
  primer.pitch = 1
  try {
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(primer)
    window.speechSynthesis.cancel()
  } catch {
    // Ignore primer failures; main utterance path will report errors.
  }
}

function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([])
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [selectedDocument, setSelectedDocument] = useState<NormalizedDocument | null>(null)
  const [selectedSourceFile, setSelectedSourceFile] = useState<SourceFileRecord | null>(null)
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([])
  const [currentParagraphIndex, setCurrentParagraphIndex] = useState(0)
  const [readerViewMode, setReaderViewMode] = useState<'original' | 'interactive'>('original')
  const [isPlaying, setIsPlaying] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [statusMessage, setStatusMessage] = useState('Import a file to begin reading locally.')
  const [ocrProgress, setOcrProgress] = useState<number | null>(null)
  const [currentWordRange, setCurrentWordRange] = useState<WordHighlightRange | null>(null)
  const [focusMode, setFocusMode] = useState(false)
  const [showTtsSetup, setShowTtsSetup] = useState(false)
  const [showOcrSetup, setShowOcrSetup] = useState(false)
  const [playbackDebug, setPlaybackDebug] = useState<string[]>([])
  const [driveUrl, setDriveUrl] = useState('')
  const [drivePath, setDrivePath] = useState('')
  const [driveName, setDriveName] = useState('')
  const [driveTags, setDriveTags] = useState('')
  const [driveNotes, setDriveNotes] = useState('')

  const paragraphRefs = useRef<Record<string, HTMLParagraphElement | null>>({})
  const playTokenRef = useRef(0)
  const currentIndexRef = useRef(0)
  const currentOffsetRef = useRef(0)
  const currentItemRef = useRef<LibraryItem | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const currentAudioUrlRef = useRef<string | null>(null)
  const playbackRetryRef = useRef(0)
  const playbackStartTimeoutRef = useRef<number | null>(null)
  const originalFrameRef = useRef<HTMLIFrameElement | null>(null)
  const highlightMissKeyRef = useRef<string | null>(null)
  const chunkRetryRef = useRef(0)
  const engineResetAttemptsRef = useRef(0)
  const fallbackStateRef = useRef({ localToBrowser: false, browserToLocal: false })
  const voicesRef = useRef<SpeechSynthesisVoice[]>([])
  const [originalDocumentUrl, setOriginalDocumentUrl] = useState<string | null>(null)
  const [originalDocxHtml, setOriginalDocxHtml] = useState<string | null>(null)

  function pushPlaybackDebug(message: string) {
    const timestamp = new Date().toLocaleTimeString()
    setPlaybackDebug((previous) => [`${timestamp} ${message}`, ...previous].slice(0, 8))
  }

  function clearOriginalFrameHighlights() {
    const frameDoc = originalFrameRef.current?.contentDocument
    if (!frameDoc) {
      return
    }

    const marks = Array.from(frameDoc.querySelectorAll('mark[data-lore-reader-highlight="true"]'))
    for (const mark of marks) {
      const parent = mark.parentNode
      if (!parent) {
        continue
      }
      parent.replaceChild(frameDoc.createTextNode(mark.textContent ?? ''), mark)
      parent.normalize()
    }
  }

  function highlightInOriginalFrame() {
    if (readerViewMode !== 'original') {
      return
    }

    if (sourceMimeType === 'application/pdf') {
      return
    }

    const frameDoc = originalFrameRef.current?.contentDocument
    if (!frameDoc?.body || !selectedDocument) {
      return
    }

    clearOriginalFrameHighlights()

    const block = selectedDocument.blocks[currentParagraphIndex]
    if (!block) {
      return
    }

    const spokenWord =
      currentWordRange && currentWordRange.blockId === block.id
        ? block.text.slice(currentWordRange.start, currentWordRange.end).trim()
        : ''

    const fallbackSnippet = block.text.trim().slice(0, 96)
    const targets = [spokenWord, fallbackSnippet].filter((value) => value.length >= 2)
    if (targets.length === 0) {
      return
    }

    const target = targets[0]
    const targetLower = target.toLowerCase()
    const missKey = `${currentParagraphIndex}:${targetLower.slice(0, 40)}`

    const frameWindow = originalFrameRef.current?.contentWindow
    const frameFind = frameWindow ? (frameWindow as Window & { find?: (...args: unknown[]) => boolean }).find : null
    if (frameWindow && frameFind?.(target, false, false, true, false, false, false)) {
      const selection = frameWindow.getSelection()
      if (selection && selection.rangeCount > 0) {
        const selectedRange = selection.getRangeAt(0)
        const mark = frameDoc.createElement('mark')
        mark.setAttribute('data-lore-reader-highlight', 'true')
        mark.style.background = '#fcd34d'
        mark.style.color = '#111827'
        mark.style.padding = '0 2px'
        mark.style.borderRadius = '2px'

        try {
          selectedRange.surroundContents(mark)
          mark.scrollIntoView({ behavior: 'smooth', block: 'center' })
          selection.removeAllRanges()
          highlightMissKeyRef.current = null
          return
        } catch {
          const fallbackNode = selectedRange.startContainer.parentElement
          fallbackNode?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          highlightMissKeyRef.current = null
          return
        }
      }
    }

    const walker = frameDoc.createTreeWalker(
      frameDoc.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const text = node.textContent ?? ''
          if (!text.trim()) {
            return NodeFilter.FILTER_REJECT
          }

          const tag = node.parentElement?.tagName
          if (tag === 'SCRIPT' || tag === 'STYLE') {
            return NodeFilter.FILTER_REJECT
          }

          return NodeFilter.FILTER_ACCEPT
        },
      },
    )

    let found = false

    while (walker.nextNode()) {
      const textNode = walker.currentNode as Text
      const fullText = textNode.textContent ?? ''
      const index = fullText.toLowerCase().indexOf(targetLower)
      if (index < 0) {
        continue
      }

      const range = frameDoc.createRange()
      range.setStart(textNode, index)
      range.setEnd(textNode, index + target.length)

      const mark = frameDoc.createElement('mark')
      mark.setAttribute('data-lore-reader-highlight', 'true')
      mark.style.background = '#fcd34d'
      mark.style.color = '#111827'
      mark.style.padding = '0 2px'
      mark.style.borderRadius = '2px'

      range.surroundContents(mark)
      mark.scrollIntoView({ behavior: 'smooth', block: 'center' })
      found = true
      break
    }

    if (!found) {
      if (highlightMissKeyRef.current !== missKey) {
        highlightMissKeyRef.current = missKey
        pushPlaybackDebug('Original view highlight could not locate text in rendered document.')
      }
    } else {
      highlightMissKeyRef.current = null
    }
  }

  useEffect(() => {
    void (async () => {
      voicesRef.current = await loadSpeechVoices()
    })()

    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => {
        voicesRef.current = window.speechSynthesis.getVoices()
      }
    }

    void (async () => {
      const [storedItems, storedSettings] = await Promise.all([listLibraryItems(), getOrCreateSettings()])
      setLibraryItems(storedItems)
      setSettings(storedSettings)
      if (storedItems[0]) {
        setSelectedItemId(storedItems[0].id)
      }
    })()
  }, [])

  const selectedItem = useMemo(
    () => libraryItems.find((item) => item.id === selectedItemId) ?? null,
    [libraryItems, selectedItemId],
  )

  useEffect(() => {
    currentItemRef.current = selectedItem
  }, [selectedItem])

  useEffect(() => {
    void (async () => {
      if (!selectedItem) {
        setSelectedDocument(null)
        setSelectedSourceFile(null)
        setCheckpoints([])
        return
      }

      const [itemCheckpoints, doc] = await Promise.all([
        listCheckpoints(selectedItem.id),
        selectedItem.localDocumentId ? db.documents.get(selectedItem.localDocumentId) : Promise.resolve(undefined),
      ])

      const sourceFile = doc?.sourceFileId ? await db.sourceFiles.get(doc.sourceFileId) : null

      setCheckpoints(itemCheckpoints)
      setSelectedDocument(doc ?? null)
      setSelectedSourceFile(sourceFile ?? null)

      if (doc && selectedItem.reading.currentBlockId) {
        const found = doc.blocks.findIndex((block) => block.id === selectedItem.reading.currentBlockId)
        const nextIndex = found >= 0 ? found : 0
        setCurrentParagraphIndex(nextIndex)
        currentIndexRef.current = nextIndex
        currentOffsetRef.current = Math.max(0, selectedItem.reading.currentOffset ?? 0)
      } else {
        setCurrentParagraphIndex(0)
        currentIndexRef.current = 0
        currentOffsetRef.current = 0
      }
    })()
  }, [selectedItem])

  useEffect(() => {
    if (!selectedSourceFile) {
      setOriginalDocumentUrl(null)
      setOriginalDocxHtml(null)
      return
    }

    const sourceName = selectedSourceFile.fileName.toLowerCase()
    const isDocxSource = selectedSourceFile.mimeType === DOCX_MIME || sourceName.endsWith('.docx')

    if (isDocxSource) {
      setOriginalDocumentUrl(null)
      let isCancelled = false

      void (async () => {
        try {
          const docxBuffer = await selectedSourceFile.data.arrayBuffer()
          const rendered = await mammoth.convertToHtml({ arrayBuffer: docxBuffer })
          if (!isCancelled) {
            setOriginalDocxHtml(rendered.value)
          }
        } catch {
          if (!isCancelled) {
            setOriginalDocxHtml(null)
            pushPlaybackDebug('DOCX original preview rendering failed. Interactive mode remains available.')
          }
        }
      })()

      return () => {
        isCancelled = true
      }
    }

    setOriginalDocxHtml(null)

    const url = URL.createObjectURL(selectedSourceFile.data)
    setOriginalDocumentUrl(url)

    return () => {
      URL.revokeObjectURL(url)
    }
  }, [selectedSourceFile])

  useEffect(() => {
    highlightInOriginalFrame()
  }, [readerViewMode, currentParagraphIndex, currentWordRange, originalDocumentUrl, selectedDocument, selectedSourceFile])

  useEffect(() => {
    if (!selectedDocument?.blocks[currentParagraphIndex]) {
      return
    }

    const block = selectedDocument.blocks[currentParagraphIndex]
    const target = paragraphRefs.current[block.id]
    if (!target) {
      return
    }

    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [currentParagraphIndex, selectedDocument])

  function updateSettingsTts(nextTts: TtsPreferences) {
    if (!settings) {
      return
    }
    const next = {
      ...settings,
      tts: nextTts,
    }
    setSettings(next)
    void saveSettings(next)
  }

  async function updateReadingProgress(
    index: number,
    status: LibraryItem['reading']['status'],
    currentOffset = 0,
  ) {
    if (!selectedDocument || !selectedItem) {
      return
    }

    const block = selectedDocument.blocks[index]
    if (!block) {
      return
    }

    const updated: LibraryItem = {
      ...selectedItem,
      reading: {
        ...selectedItem.reading,
        status,
        currentBlockId: block.id,
        currentOffset,
        currentChapter: block.chapterTitle ?? null,
        currentPage: block.pageNumber ?? null,
        lastOpenedAt: new Date().toISOString(),
      },
      tts: settings?.tts ?? selectedItem.tts,
      updatedAt: new Date().toISOString(),
    }

    await saveLibraryItem(updated)
    setLibraryItems((previous) => previous.map((item) => (item.id === updated.id ? updated : item)))
  }

  function stopPlayback() {
    playTokenRef.current += 1
    setIsPlaying(false)
    setIsPaused(false)
    setCurrentWordRange(null)

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }

    engineResetAttemptsRef.current = 0
    fallbackStateRef.current = { localToBrowser: false, browserToLocal: false }

    if (playbackStartTimeoutRef.current !== null) {
      window.clearTimeout(playbackStartTimeoutRef.current)
      playbackStartTimeoutRef.current = null
    }

    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current.src = ''
      audioRef.current.load()
    }

    if (currentAudioUrlRef.current) {
      URL.revokeObjectURL(currentAudioUrlRef.current)
      currentAudioUrlRef.current = null
    }
  }

  function setReadingIndex(index: number, offset = 0) {
    const safeIndex = Math.max(0, Math.min(index, (selectedDocument?.blocks.length ?? 1) - 1))
    const safeOffset = Math.max(0, offset)
    setCurrentParagraphIndex(safeIndex)
    currentIndexRef.current = safeIndex
    currentOffsetRef.current = safeOffset
    setCurrentWordRange(null)
    void updateReadingProgress(safeIndex, 'in_progress', safeOffset)
  }

  function moveToParagraph(index: number, offset = 0, shouldStartPlayback = false) {
    const safeIndex = Math.max(0, Math.min(index, Math.max(0, (selectedDocument?.blocks.length ?? 1) - 1)))
    setReadingIndex(safeIndex, offset)
    if (shouldStartPlayback && selectedItem?.type === 'local_file') {
      startPlayback(safeIndex, offset)
    }
  }

  function fallbackFromLocalToBrowser(index: number, token: number, offset: number, reason: string): boolean {
    if (token !== playTokenRef.current) {
      return false
    }
    if (fallbackStateRef.current.localToBrowser) {
      return false
    }
    if (!('speechSynthesis' in window)) {
      return false
    }

    fallbackStateRef.current.localToBrowser = true
    setStatusMessage('Local TTS failed. Falling back to Browser TTS from current position.')
    pushPlaybackDebug(`Fallback local->browser at paragraph ${index + 1}, char ${offset}. Reason: ${reason}`)
    void (async () => {
      voicesRef.current = await loadSpeechVoices()
      if (token !== playTokenRef.current) {
        return
      }
      playBrowserFrom(index, token, offset)
    })()
    return true
  }

  function fallbackFromBrowserToLocal(index: number, token: number, offset: number, reason: string): boolean {
    if (token !== playTokenRef.current) {
      return false
    }
    if (fallbackStateRef.current.browserToLocal) {
      return false
    }
    if (!settings || !selectedDocument) {
      return false
    }

    fallbackStateRef.current.browserToLocal = true
    setStatusMessage('Browser TTS failed. Falling back to Local TTS from current position.')
    pushPlaybackDebug(`Fallback browser->local at paragraph ${index + 1}, char ${offset}. Reason: ${reason}`)
    void playLocalFrom(index, token, offset)
    return true
  }

  function playBrowserFrom(index: number, token: number, startOffset = 0) {
    if (!selectedDocument || !settings) {
      return
    }

    if (!('speechSynthesis' in window)) {
      if (fallbackFromBrowserToLocal(index, token, startOffset, 'speech_synthesis_unavailable')) {
        return
      }
      setStatusMessage('Browser TTS is not available in this browser.')
      pushPlaybackDebug('Browser TTS unavailable in this browser; no local fallback available.')
      stopPlayback()
      return
    }

    if (index >= selectedDocument.blocks.length) {
      setStatusMessage('Reached the end of document.')
      pushPlaybackDebug('Reached end of document.')
      stopPlayback()
      return
    }

    const block = selectedDocument.blocks[index]
    setCurrentParagraphIndex(index)
    currentIndexRef.current = index
    currentOffsetRef.current = startOffset
    setCurrentWordRange(null)
    void updateReadingProgress(index, 'in_progress', startOffset)

    const speechText = sanitizeSpeechText(startOffset > 0 ? block.text.slice(startOffset) : block.text)
    if (!speechText.trim()) {
      const nextIndex = index + 1
      if (nextIndex < selectedDocument.blocks.length) {
        playBrowserFrom(nextIndex, token)
      } else {
        void updateReadingProgress(index, 'completed')
        pushPlaybackDebug('Playback completed.')
        stopPlayback()
      }
      return
    }

    const chunks = splitSpeechChunks(speechText)
    if (chunks.length === 0) {
      const nextIndex = index + 1
      if (nextIndex < selectedDocument.blocks.length) {
        playBrowserFrom(nextIndex, token)
      } else {
        void updateReadingProgress(index, 'completed')
        pushPlaybackDebug('Playback completed.')
        stopPlayback()
      }
      return
    }

    const speakChunk = (chunkIndex: number) => {
      if (token !== playTokenRef.current) {
        return
      }

      const chunk = chunks[chunkIndex]
      if (!chunk) {
        const nextIndex = index + 1
        if (nextIndex < selectedDocument.blocks.length) {
          playBrowserFrom(nextIndex, token)
        } else {
          void updateReadingProgress(index, 'completed')
          pushPlaybackDebug('Playback completed.')
          stopPlayback()
        }
        return
      }

      const restartChunkAfterEngineReset = () => {
        if (token !== playTokenRef.current) {
          return true
        }

        const restartOffset = startOffset + chunk.start
        currentOffsetRef.current = restartOffset

        if (engineResetAttemptsRef.current >= 2) {
          pushPlaybackDebug('Browser TTS reset limit reached for this start.')
          if (fallbackFromBrowserToLocal(index, token, restartOffset, 'browser_reset_limit')) {
            return true
          }
          pushPlaybackDebug('No local fallback available. Skipping this chunk.')
          return false
        }

        engineResetAttemptsRef.current += 1
        playbackRetryRef.current = 0
        chunkRetryRef.current = 0

        if (playbackStartTimeoutRef.current !== null) {
          window.clearTimeout(playbackStartTimeoutRef.current)
          playbackStartTimeoutRef.current = null
        }

        pushPlaybackDebug(
          `Resetting Browser TTS engine and restarting paragraph ${index + 1} from char ${restartOffset}.`,
        )

        try {
          window.speechSynthesis.cancel()
          primeSpeechSynthesis()
        } catch {
          // Ignore reset errors and try restarting playback anyway.
        }

        void (async () => {
          voicesRef.current = await loadSpeechVoices()
          if (token !== playTokenRef.current) {
            return
          }
          playBrowserFrom(index, token, restartOffset)
        })()

        return true
      }

      const utterance = new SpeechSynthesisUtterance(chunk.text)
      let chunkStarted = false
      utterance.rate = chunkRetryRef.current > 0 ? 1 : settings.tts.speed
      utterance.pitch = chunkRetryRef.current > 0 ? 1 : settings.tts.pitch
      utterance.volume = settings.tts.volume

      if (settings.tts.voiceId !== 'default' && chunkRetryRef.current === 0) {
        const voices = voicesRef.current.length > 0 ? voicesRef.current : window.speechSynthesis.getVoices()
        const selectedVoice = voices.find((voice) => voice.voiceURI === settings.tts.voiceId)
        if (selectedVoice) {
          utterance.voice = selectedVoice
        }
      }

      utterance.onend = () => {
        chunkRetryRef.current = 0
        pushPlaybackDebug(`Paragraph ${index + 1} chunk ${chunkIndex + 1}/${chunks.length} ended.`)
        if (playbackStartTimeoutRef.current !== null) {
          window.clearTimeout(playbackStartTimeoutRef.current)
          playbackStartTimeoutRef.current = null
        }
        if (token !== playTokenRef.current) {
          return
        }
        speakChunk(chunkIndex + 1)
      }

      utterance.onerror = (event) => {
        if (playbackStartTimeoutRef.current !== null) {
          window.clearTimeout(playbackStartTimeoutRef.current)
          playbackStartTimeoutRef.current = null
        }

        if (event.error === 'interrupted' || event.error === 'canceled') {
          if (!chunkStarted && chunkRetryRef.current < 2) {
            chunkRetryRef.current += 1
            pushPlaybackDebug(
              `Browser TTS ${event.error} during startup on paragraph ${index + 1}, chunk ${chunkIndex + 1}. Retrying startup (${chunkRetryRef.current}/2).`,
            )
            window.setTimeout(() => {
              if (token !== playTokenRef.current) {
                return
              }
              speakChunk(chunkIndex)
            }, 120)
            return
          }

          if (!chunkStarted) {
            pushPlaybackDebug(
              `Browser TTS ${event.error} before speech start on paragraph ${index + 1}, chunk ${chunkIndex + 1}.`,
            )
            const chunkOffset = startOffset + chunk.start
            if (fallbackFromBrowserToLocal(index, token, chunkOffset, `browser_startup_${event.error}`)) {
              return
            }
            if (restartChunkAfterEngineReset()) {
              return
            }
            speakChunk(chunkIndex + 1)
            return
          }

          pushPlaybackDebug(
            `Browser TTS ${event.error} mid-chunk on paragraph ${index + 1}, chunk ${chunkIndex + 1}; continuing.`,
          )
          speakChunk(chunkIndex + 1)
          return
        }

        if (chunkRetryRef.current < 1) {
          chunkRetryRef.current += 1
          pushPlaybackDebug(
            `Browser TTS error on paragraph ${index + 1}, chunk ${chunkIndex + 1}. Retrying safer settings.`,
          )
          speakChunk(chunkIndex)
          return
        }

        chunkRetryRef.current = 0
        pushPlaybackDebug(`Browser TTS error on paragraph ${index + 1}, chunk ${chunkIndex + 1}.`)
        const chunkOffset = startOffset + chunk.start
        if (fallbackFromBrowserToLocal(index, token, chunkOffset, `browser_error_${event.error}`)) {
          return
        }
        if (restartChunkAfterEngineReset()) {
          return
        }
        pushPlaybackDebug(`Skipping paragraph ${index + 1}, chunk ${chunkIndex + 1} after reset attempts.`)
        speakChunk(chunkIndex + 1)
      }

      utterance.onstart = () => {
        chunkStarted = true
        chunkRetryRef.current = 0
        engineResetAttemptsRef.current = 0
        if (playbackStartTimeoutRef.current !== null) {
          window.clearTimeout(playbackStartTimeoutRef.current)
          playbackStartTimeoutRef.current = null
        }
        setStatusMessage(`Reading paragraph ${index + 1}.`)
        pushPlaybackDebug(`Browser TTS started on paragraph ${index + 1}, chunk ${chunkIndex + 1}.`)
      }

      utterance.onboundary = (event) => {
        if (token !== playTokenRef.current) {
          return
        }
        const spokenRange = getSpokenTokenRange(chunk.text, event.charIndex)
        if (!spokenRange) {
          return
        }
        const range = {
          start: spokenRange.start + startOffset + chunk.start,
          end: spokenRange.end + startOffset + chunk.start,
        }
        currentOffsetRef.current = range.start
        setCurrentWordRange({
          blockId: block.id,
          start: range.start,
          end: range.end,
        })
      }

      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume()
      }

      window.setTimeout(() => {
        if (token !== playTokenRef.current) {
          return
        }
        window.speechSynthesis.speak(utterance)
      }, 0)

      playbackStartTimeoutRef.current = window.setTimeout(() => {
        if (token !== playTokenRef.current) {
          return
        }
        if (window.speechSynthesis.speaking) {
          return
        }

        if (playbackRetryRef.current < 1) {
          playbackRetryRef.current += 1
          chunkRetryRef.current = 1
          pushPlaybackDebug('Speech engine did not start, retrying chunk once with safer settings.')
          speakChunk(chunkIndex)
          return
        }

        playbackRetryRef.current = 0
        chunkRetryRef.current = 0
        pushPlaybackDebug('Speech engine failed to start this chunk after retry.')
        const chunkOffset = startOffset + chunk.start
        if (fallbackFromBrowserToLocal(index, token, chunkOffset, 'browser_start_timeout')) {
          return
        }
        if (restartChunkAfterEngineReset()) {
          return
        }
        pushPlaybackDebug('Chunk skipped after Browser TTS reset attempts were exhausted.')
        speakChunk(chunkIndex + 1)
      }, 2500)
    }

    speakChunk(0)
    return
  }

  async function playLocalFrom(index: number, token: number, startOffset = 0) {
    if (!selectedDocument || !settings) {
      return
    }

    if (index >= selectedDocument.blocks.length) {
      setStatusMessage('Reached the end of document.')
      stopPlayback()
      return
    }

    const block = selectedDocument.blocks[index]
    setCurrentParagraphIndex(index)
    currentIndexRef.current = index
    currentOffsetRef.current = startOffset
    await updateReadingProgress(index, 'in_progress', startOffset)

    const speechText = startOffset > 0 ? block.text.slice(startOffset) : block.text
    if (!speechText.trim()) {
      const nextIndex = index + 1
      if (nextIndex < selectedDocument.blocks.length) {
        await playLocalFrom(nextIndex, token)
      } else {
        await updateReadingProgress(index, 'completed')
        stopPlayback()
      }
      return
    }

    try {
      const blob = await requestLocalTtsAudio(
        settings.tts.localServerUrl,
        speechText,
        settings.tts.voiceId,
        settings.tts.speed,
      )
      pushPlaybackDebug(`Local TTS audio received for paragraph ${index + 1}.`)
      if (token !== playTokenRef.current) {
        return
      }

      if (!audioRef.current) {
        audioRef.current = new Audio()
      }

      const audio = audioRef.current

      if (currentAudioUrlRef.current) {
        URL.revokeObjectURL(currentAudioUrlRef.current)
      }
      const url = URL.createObjectURL(blob)
      currentAudioUrlRef.current = url

      audio.src = url
      audio.onended = () => {
        if (currentAudioUrlRef.current === url) {
          URL.revokeObjectURL(url)
          currentAudioUrlRef.current = null
        }
        if (token !== playTokenRef.current) {
          return
        }
        void playLocalFrom(index + 1, token)
      }
      audio.onerror = () => {
        if (currentAudioUrlRef.current === url) {
          URL.revokeObjectURL(url)
          currentAudioUrlRef.current = null
        }
        if (fallbackFromLocalToBrowser(index, token, currentOffsetRef.current, 'local_audio_error')) {
          return
        }
        setStatusMessage('Local TTS playback failed. You can continue with browser TTS.')
        stopPlayback()
      }
      await audio.play()
      setStatusMessage(`Reading paragraph ${index + 1}.`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'local_request_failed'
      if (fallbackFromLocalToBrowser(index, token, startOffset, reason)) {
        return
      }
      setStatusMessage('Local TTS is not running. You can continue with browser TTS or follow the local setup guide.')
      pushPlaybackDebug(`Local TTS request/playback failed: ${reason}`)
      stopPlayback()
    }
  }

  function startPlayback(fromIndex = currentIndexRef.current, fromOffset = 0) {
    if (!selectedDocument || !settings) {
      return
    }
    if (selectedItem?.type !== 'local_file') {
      setStatusMessage('Open a local document to start playback.')
      return
    }

    const token = playTokenRef.current + 1
    playTokenRef.current = token
    playbackRetryRef.current = 0
    chunkRetryRef.current = 0
    engineResetAttemptsRef.current = 0
    fallbackStateRef.current = { localToBrowser: false, browserToLocal: false }
    setIsPlaying(true)
    setIsPaused(false)
    setCurrentWordRange(null)

    if (settings.tts.mode === 'local') {
      pushPlaybackDebug(`Starting Local TTS from paragraph ${fromIndex + 1}, offset ${fromOffset}.`)
      void playLocalFrom(fromIndex, token, fromOffset)
      return
    }

    if ('speechSynthesis' in window) {
      primeSpeechSynthesis()
      window.speechSynthesis.cancel()
    }
    pushPlaybackDebug(`Starting Browser TTS from paragraph ${fromIndex + 1}, offset ${fromOffset}.`)
    void (async () => {
      voicesRef.current = await loadSpeechVoices()
      playBrowserFrom(fromIndex, token, fromOffset)
    })()
  }

  function pausePlayback() {
    if (!isPlaying) {
      return
    }
    void updateReadingProgress(currentIndexRef.current, 'in_progress', currentOffsetRef.current)
    setIsPaused(true)
    if (settings?.tts.mode === 'local') {
      audioRef.current?.pause()
      return
    }
    window.speechSynthesis.pause()
  }

  function continueFromCurrentPoint() {
    if (!selectedDocument) {
      return
    }
    startPlayback(currentIndexRef.current, currentOffsetRef.current)
  }

  function resetBrowserTtsFromCurrentPoint() {
    if (!selectedDocument || selectedItem?.type !== 'local_file') {
      return
    }

    if (!('speechSynthesis' in window)) {
      setStatusMessage('Browser TTS is not available in this browser.')
      return
    }

    if (settings?.tts.mode === 'local') {
      setStatusMessage('Switch to Browser TTS mode to reset browser speech.')
      return
    }

    if (playbackStartTimeoutRef.current !== null) {
      window.clearTimeout(playbackStartTimeoutRef.current)
      playbackStartTimeoutRef.current = null
    }

    try {
      window.speechSynthesis.cancel()
      primeSpeechSynthesis()
    } catch {
      // Ignore reset failures and continue trying to restart from the selected point.
    }

    pushPlaybackDebug(
      `Manual Browser TTS reset at paragraph ${currentIndexRef.current + 1}, char ${currentOffsetRef.current}.`,
    )
    setStatusMessage('Browser TTS reset. Restarting from selected position.')
    startPlayback(currentIndexRef.current, currentOffsetRef.current)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const targetTag = target?.tagName
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || target?.isContentEditable) {
        return
      }

      if (event.code === 'Space') {
        event.preventDefault()
        if (!selectedDocument) {
          return
        }
        if (!isPlaying) {
          startPlayback()
          return
        }
        if (isPaused) {
          resumePlayback()
          return
        }
        pausePlayback()
        return
      }

      if (event.code === 'ArrowRight') {
        event.preventDefault()
        moveToParagraph(currentIndexRef.current + 1, 0, isPlaying)
        return
      }

      if (event.code === 'ArrowLeft') {
        event.preventDefault()
        moveToParagraph(currentIndexRef.current - 1, 0, isPlaying)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isPaused, isPlaying, selectedDocument, selectedItem, settings])

  function resumePlayback() {
    if (!isPlaying || !isPaused) {
      return
    }

    setIsPaused(false)
    if (settings?.tts.mode === 'local') {
      if (audioRef.current && audioRef.current.paused && audioRef.current.src) {
        void audioRef.current.play()
        pushPlaybackDebug('Resumed local audio element.')
        return
      }
      pushPlaybackDebug('Local audio could not resume directly, continuing from saved point.')
      continueFromCurrentPoint()
      return
    }

    if (window.speechSynthesis.speaking && window.speechSynthesis.paused) {
      window.speechSynthesis.resume()
      pushPlaybackDebug('Resumed browser speech synthesis.')
      return
    }

    pushPlaybackDebug('Browser speech was not resumable, continuing from saved point.')
    continueFromCurrentPoint()
  }

  function skipToChosenPoint() {
    if (!selectedDocument || selectedDocument.blocks.length === 0) {
      return
    }

    const paragraphInput = window.prompt(
      `Skip to paragraph number (1-${selectedDocument.blocks.length})`,
      String(currentIndexRef.current + 1),
    )
    if (!paragraphInput) {
      return
    }

    const requestedIndex = Number(paragraphInput) - 1
    if (!Number.isFinite(requestedIndex)) {
      setStatusMessage('Invalid paragraph number.')
      return
    }

    const safeIndex = Math.max(0, Math.min(Math.floor(requestedIndex), selectedDocument.blocks.length - 1))
    const blockTextLength = selectedDocument.blocks[safeIndex]?.text.length ?? 0
    const offsetInput = window.prompt(
      `Optional character offset in paragraph (0-${Math.max(0, blockTextLength - 1)}). Leave empty for start.`,
      '0',
    )

    let safeOffset = 0
    if (offsetInput && offsetInput.trim().length > 0) {
      const parsedOffset = Number(offsetInput)
      if (!Number.isFinite(parsedOffset)) {
        setStatusMessage('Invalid character offset.')
        return
      }
      safeOffset = Math.max(0, Math.min(Math.floor(parsedOffset), Math.max(0, blockTextLength - 1)))
    }

    setReadingIndex(safeIndex, safeOffset)
    startPlayback(safeIndex, safeOffset)
  }

  async function onImportDocument(file: File | null) {
    if (!file || !settings) {
      return
    }
    try {
      const item = await importDocument(file, settings.tts)
      const updatedItems = [item, ...libraryItems]
      setLibraryItems(updatedItems)
      setSelectedItemId(item.id)
      setStatusMessage(`Imported ${file.name} locally.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Import failed'
      setStatusMessage(message)
    }
  }

  async function saveOcrResultAsDocument(text: string, source: 'browser' | 'local', confidence?: number) {
    if (!settings) {
      return
    }
    const paragraphs = splitToParagraphs(text)
    if (paragraphs.length === 0) {
      setStatusMessage('OCR produced no text.')
      return
    }

    const now = new Date().toISOString()
    const documentId = createId('doc')
    const doc: NormalizedDocument = {
      id: documentId,
      title: `OCR ${new Date().toLocaleString()}`,
      mimeType: 'text/plain',
      sourceType: 'ocr',
      blocks: paragraphs.map((paragraph) => ({
        id: createId('block'),
        text: paragraph,
      })),
      ocrMetadata: {
        source,
        language: settings.ocrDefaultLanguage,
        confidence,
        processedAt: now,
      },
      createdAt: now,
      updatedAt: now,
    }
    await db.documents.put(doc)

    const item: LibraryItem = {
      id: createId('item_local'),
      type: 'local_file',
      provider: 'local',
      name: doc.title,
      mimeType: 'text/plain',
      localDocumentId: doc.id,
      displayPath: `OCR/${doc.title}`,
      tags: ['ocr'],
      reading: {
        status: 'in_progress',
        progressType: 'block_id',
        currentBlockId: doc.blocks[0]?.id ?? null,
        currentOffset: 0,
        currentChapter: null,
        currentPage: null,
        lastOpenedAt: now,
      },
      tts: settings.tts,
      createdAt: now,
      updatedAt: now,
    }
    await saveLibraryItem(item)
    setLibraryItems((previous) => [item, ...previous])
    setSelectedItemId(item.id)
    setStatusMessage('OCR text saved as a local document.')
  }

  async function onBrowserOcr(file: File | null) {
    if (!file || !settings) {
      return
    }
    try {
      setOcrProgress(0)
      const result = await runBrowserOcr(file, settings.ocrDefaultLanguage, (value) => {
        setOcrProgress(value)
      })
      setOcrProgress(null)
      await saveOcrResultAsDocument(result.text, 'browser', result.metadata.confidence)
    } catch {
      setOcrProgress(null)
      setStatusMessage('Browser OCR failed. You can try Local OCR setup.')
    }
  }

  async function onLocalOcr(file: File | null) {
    if (!file || !settings) {
      return
    }
    try {
      const result = await requestLocalOcr('http://localhost:5051', file, settings.ocrDefaultLanguage)
      await saveOcrResultAsDocument(result.text, 'local', result.confidence)
    } catch {
      setStatusMessage('Local OCR is not running. You can continue with browser OCR or follow local OCR setup.')
    }
  }

  async function onAddDriveReference() {
    if (!settings || !driveUrl.trim()) {
      return
    }
    const item = buildDriveReferenceItem(
      {
        originalUrl: driveUrl.trim(),
        displayPath: drivePath.trim(),
        displayName: driveName.trim(),
        tags: parseTags(driveTags),
        notes: driveNotes.trim() || undefined,
      },
      settings.tts,
    )
    await saveLibraryItem(item)
    setLibraryItems((previous) => [item, ...previous])
    setSelectedItemId(item.id)
    setDriveUrl('')
    setDrivePath('')
    setDriveName('')
    setDriveTags('')
    setDriveNotes('')
    setStatusMessage('Google Drive reference saved locally without login.')
  }

  // TODO: Future extension point for optional Google Drive API integration without changing
  // the default no-login workflow. Keep manual references as the baseline behavior.

  async function createCheckpoint() {
    if (!selectedItem || !selectedDocument || !settings) {
      return
    }
    const block = selectedDocument.blocks[currentParagraphIndex]
    if (!block) {
      return
    }
    const titleInput = window.prompt('Checkpoint title', `Checkpoint ${new Date().toLocaleString()}`)
    if (!titleInput) {
      return
    }
    const note = window.prompt('Optional note', '') ?? undefined
    const now = new Date().toISOString()

    const checkpoint: Checkpoint = {
      checkpointId: createId('checkpoint'),
      libraryItemId: selectedItem.id,
      documentId: selectedDocument.id,
      title: titleInput,
      chapterId: block.chapterId,
      chapterTitle: block.chapterTitle,
      blockId: block.id,
      pageNumber: block.pageNumber,
      textOffset: selectedItem.reading.currentOffset,
      textPreview: block.text.slice(0, 180),
      note,
      createdAt: now,
      updatedAt: now,
      playbackSpeed: settings.tts.speed,
      voiceId: settings.tts.voiceId,
    }

    await upsertCheckpoint(checkpoint)
    setCheckpoints((previous) => [checkpoint, ...previous])
  }

  async function renameCheckpoint(checkpoint: Checkpoint) {
    const title = window.prompt('Rename checkpoint', checkpoint.title)
    if (!title) {
      return
    }
    const next: Checkpoint = {
      ...checkpoint,
      title,
      updatedAt: new Date().toISOString(),
    }
    await upsertCheckpoint(next)
    setCheckpoints((previous) => previous.map((item) => (item.checkpointId === next.checkpointId ? next : item)))
  }

  async function editCheckpointNote(checkpoint: Checkpoint) {
    const note = window.prompt('Edit checkpoint note', checkpoint.note ?? '')
    if (note === null) {
      return
    }
    const next: Checkpoint = {
      ...checkpoint,
      note,
      updatedAt: new Date().toISOString(),
    }
    await upsertCheckpoint(next)
    setCheckpoints((previous) => previous.map((item) => (item.checkpointId === next.checkpointId ? next : item)))
  }

  async function removeCheckpoint(checkpointId: string) {
    await deleteCheckpoint(checkpointId)
    setCheckpoints((previous) => previous.filter((item) => item.checkpointId !== checkpointId))
  }

  function jumpToCheckpoint(checkpoint: Checkpoint) {
    if (!selectedDocument) {
      return
    }
    const index = selectedDocument.blocks.findIndex((block) => block.id === checkpoint.blockId)
    if (index >= 0) {
      setReadingIndex(index)
    }
  }

  async function onExportLibrary() {
    const manifest = await exportManifest()
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lore-reader-library-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function onImportManifest(file: File | null) {
    if (!file) {
      return
    }

    try {
      const raw = JSON.parse(await file.text()) as unknown
      if (!validateManifest(raw)) {
        setStatusMessage('Import failed: invalid library file format.')
        return
      }
      const result = await importManifest(raw)
      const refreshed = await listLibraryItems()
      setLibraryItems(refreshed)
      setStatusMessage(`Library imported: ${result.added} added, ${result.merged} merged.`)
    } catch {
      setStatusMessage('Import failed: invalid JSON or unsupported schema.')
    }
  }

  async function clearCacheKeepReferences() {
    const confirmed = window.confirm(
      'Clear local cache and imported documents? Saved references will be kept.',
    )
    if (!confirmed) {
      return
    }

    stopPlayback()

    const references = libraryItems.filter((item) => item.type === 'drive_reference')

    await db.transaction('rw', db.libraryItems, db.documents, db.checkpoints, db.sourceFiles, async () => {
      await db.documents.clear()
      await db.checkpoints.clear()
      await db.sourceFiles.clear()
      await db.libraryItems.clear()
      if (references.length > 0) {
        await db.libraryItems.bulkPut(references)
      }
    })

    try {
      if ('caches' in window) {
        const cacheKeys = await window.caches.keys()
        await Promise.all(cacheKeys.map((key) => window.caches.delete(key)))
      }
    } catch {
      // Ignore Cache API failures in browsers that restrict it.
    }

    window.localStorage.clear()
    window.sessionStorage.clear()

    const refreshed = await listLibraryItems()
    setLibraryItems(refreshed)
    setSelectedItemId(refreshed[0]?.id ?? null)
    setSelectedDocument(null)
    setSelectedSourceFile(null)
    setCheckpoints([])
    setCurrentParagraphIndex(0)
    currentIndexRef.current = 0
    currentOffsetRef.current = 0
    setCurrentWordRange(null)
    setStatusMessage('Cache cleared. Saved references were kept.')
  }

  async function testLocalTts() {
    if (!settings) {
      return
    }
    try {
      const health = await checkLocalTtsHealth(settings.tts.localServerUrl)
      const sample = await requestLocalTtsAudio(
        settings.tts.localServerUrl,
        'This is a local TTS connection test.',
        health.voices[0]?.id ?? 'default',
        settings.tts.speed,
      )
      const url = URL.createObjectURL(sample)
      const audio = new Audio(url)
      await audio.play()
      setStatusMessage(`Local TTS connected: ${health.engine}`)
      audio.onended = () => {
        URL.revokeObjectURL(url)
      }
    } catch {
      setStatusMessage('Local TTS is not running. You can continue with browser TTS or follow the local setup guide.')
    }
  }

  async function testLocalOcr() {
    try {
      const health = await checkLocalOcrHealth('http://localhost:5051')

      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 120
      const context = canvas.getContext('2d')
      if (!context) {
        setStatusMessage('Canvas is unavailable in this browser.')
        return
      }
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.fillStyle = '#111111'
      context.font = '32px serif'
      context.fillText('Lore Reader OCR Test', 20, 75)

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) {
        setStatusMessage('Unable to create OCR test image.')
        return
      }

      const result = await requestLocalOcr('http://localhost:5051', blob, 'eng')
      setStatusMessage(`Local OCR connected: ${health.engine}, sample text: ${result.text.slice(0, 40)}`)
    } catch {
      setStatusMessage('Local OCR is not running. You can continue with browser OCR or follow local OCR setup.')
    }
  }

  const blockCount = selectedDocument?.blocks.length ?? 0
  const currentBlock = selectedDocument?.blocks[currentParagraphIndex] ?? null
  const sourceMimeType = selectedSourceFile?.mimeType || selectedDocument?.mimeType || ''
  const isDocxSource = sourceMimeType === DOCX_MIME || selectedDocument?.sourceType === 'docx'
  const playbackProgressPercent = blockCount > 0 ? ((currentParagraphIndex + 1) / blockCount) * 100 : 0
  const wordsInDocument = selectedDocument?.blocks.reduce((acc, block) => acc + block.text.split(/\s+/).length, 0) ?? 0
  const wordsPerMinute = Math.max(120, Math.round(180 * (settings?.tts.speed ?? 1)))
  const estimatedMinutes = wordsInDocument > 0 ? Math.max(1, Math.ceil(wordsInDocument / wordsPerMinute)) : 0
  const canEmbedOriginal =
    sourceMimeType.startsWith('text/') ||
    sourceMimeType === 'application/pdf' ||
    sourceMimeType === 'application/json' ||
    isDocxSource

  return (
    <div className="min-h-screen bg-gradient-to-b from-amber-50 via-orange-50 to-white text-slate-900">
      <header className="border-b border-orange-200 bg-white/80 px-4 py-3 backdrop-blur">
        <h1 className="text-xl font-semibold">Private Local Document Reader</h1>
        <p className="text-sm text-slate-700">
          Private Local Document Reader does not require login. It does not connect to your Google account.
          Google Drive links are saved only as personal references in your browser and in your exported
          library file.
        </p>
      </header>

      <main className={`${focusMode ? 'p-4 pb-28' : 'grid grid-cols-1 gap-4 p-4 pb-28 md:grid-cols-[280px_1fr_320px]'}`}>
        <aside className={`${focusMode ? 'hidden' : 'space-y-4 rounded-xl border border-orange-200 bg-white p-3'}`}>
          <div>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">Library</h2>
            <div className="space-y-2">
              {libraryItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedItemId(item.id)}
                  className={`w-full rounded-md border p-2 text-left text-sm ${
                    item.id === selectedItemId
                      ? 'border-amber-400 bg-amber-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="font-medium">{item.name}</div>
                  <div className="text-xs text-slate-500">{item.provider}</div>
                </button>
              ))}
              {libraryItems.length === 0 ? <p className="text-xs text-slate-500">No items yet.</p> : null}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">Import Document</label>
            <input
              type="file"
              accept={acceptedFiles}
              onChange={(event) => {
                void onImportDocument(event.target.files?.[0] ?? null)
                event.target.value = ''
              }}
              className="block w-full text-xs"
            />
            <p className="text-xs text-slate-500">TXT, PDF, DOCX, EPUB, Markdown, HTML. All local.</p>
          </div>

          <div className="space-y-2 rounded-md border border-slate-200 p-2">
            <p className="text-xs font-semibold text-slate-700">Add Drive Reference (No Login)</p>
            <input
              value={driveUrl}
              onChange={(event) => setDriveUrl(event.target.value)}
              placeholder="Google URL or manual path"
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              value={drivePath}
              onChange={(event) => setDrivePath(event.target.value)}
              placeholder="Display path"
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              value={driveName}
              onChange={(event) => setDriveName(event.target.value)}
              placeholder="Display title"
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <input
              value={driveTags}
              onChange={(event) => setDriveTags(event.target.value)}
              placeholder="Tags (comma separated)"
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <textarea
              value={driveNotes}
              onChange={(event) => setDriveNotes(event.target.value)}
              placeholder="Notes"
              rows={2}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                void onAddDriveReference()
              }}
              className="w-full rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white"
            >
              Save Reference
            </button>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                void onExportLibrary()
              }}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            >
              Export Library JSON
            </button>
            <label className="block text-xs font-medium text-slate-700">Import Library JSON</label>
            <input
              type="file"
              accept="application/json"
              onChange={(event) => {
                void onImportManifest(event.target.files?.[0] ?? null)
                event.target.value = ''
              }}
              className="block w-full text-xs"
            />
            <button
              type="button"
              onClick={() => {
                void clearCacheKeepReferences()
              }}
              className="w-full rounded border border-red-300 bg-red-50 px-2 py-1 text-xs text-red-700"
            >
              Clear Cache (Keep References)
            </button>
          </div>
        </aside>

        <section className={`rounded-xl border border-orange-200 bg-white p-4 ${focusMode ? 'mx-auto max-w-5xl' : ''}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">{selectedItem?.name ?? 'Reader'}</h2>
              <p className="text-xs text-slate-600">
                Paragraphs: {blockCount}{estimatedMinutes > 0 ? ` • Est. ${estimatedMinutes} min listen` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setReaderViewMode('original')}
                className={`rounded border px-2 py-1 text-xs ${
                  readerViewMode === 'original'
                    ? 'border-amber-400 bg-amber-50 text-slate-900'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                Original Document
              </button>
              <button
                type="button"
                onClick={() => setReaderViewMode('interactive')}
                className={`rounded border px-2 py-1 text-xs ${
                  readerViewMode === 'interactive'
                    ? 'border-amber-400 bg-amber-50 text-slate-900'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                Interactive Reading
              </button>
              <button
                type="button"
                onClick={createCheckpoint}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
                disabled={!selectedDocument}
              >
                Add Checkpoint
              </button>
              <button
                type="button"
                onClick={() => setFocusMode((value) => !value)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              >
                {focusMode ? 'Exit Focus' : 'Focus Mode'}
              </button>
            </div>
          </div>

          {selectedItem?.type === 'drive_reference' ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-medium">Drive reference only</p>
              <p className="text-xs text-slate-600">
                This item is a saved reference. No login is used and no Drive file is downloaded by this app.
              </p>
              {selectedItem.originalUrl ? (
                <a
                  href={selectedItem.originalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs text-blue-700 underline"
                >
                  Open Saved Link
                </a>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {readerViewMode === 'original' ? (
                <div className="space-y-3">
                  {originalDocumentUrl && sourceMimeType === 'application/pdf' ? (
                    <object
                      data={originalDocumentUrl}
                      type="application/pdf"
                      className="h-[66vh] w-full rounded-lg border border-slate-200"
                    >
                      <p className="p-3 text-sm text-slate-700">Your browser cannot render this PDF inline.</p>
                    </object>
                  ) : null}

                  {isDocxSource && originalDocxHtml ? (
                    <iframe
                      ref={originalFrameRef}
                      srcDoc={originalDocxHtml}
                      title="Original DOCX document"
                      onLoad={() => {
                        highlightInOriginalFrame()
                      }}
                      className="h-[66vh] w-full rounded-lg border border-slate-200"
                    />
                  ) : null}

                  {originalDocumentUrl && canEmbedOriginal && sourceMimeType !== 'application/pdf' && !isDocxSource ? (
                    <iframe
                      ref={originalFrameRef}
                      src={originalDocumentUrl}
                      title="Original document"
                      onLoad={() => {
                        highlightInOriginalFrame()
                      }}
                      className="h-[66vh] w-full rounded-lg border border-slate-200"
                    />
                  ) : null}

                  {!isDocxSource && (!originalDocumentUrl || !canEmbedOriginal) ? (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                      Original-format preview is unavailable for this file type in-browser. Use Interactive
                      Reading for click-to-word TTS and synced highlighting.
                    </div>
                  ) : null}

                  {isDocxSource && !originalDocxHtml ? (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                      DOCX preview is still loading or could not be rendered in this browser. Use Interactive
                      Reading while preview initializes.
                    </div>
                  ) : null}

                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">Now Reading</p>
                    <p className="mt-1 text-sm text-amber-950">{currentBlock?.text ?? 'No active paragraph selected yet.'}</p>
                  </div>
                </div>
              ) : (
                <ReaderParagraphs
                  blocks={selectedDocument?.blocks ?? []}
                  currentIndex={currentParagraphIndex}
                  currentWordRange={currentWordRange}
                  onWordSelect={(index, startOffset) => {
                    setReadingIndex(index, startOffset)
                    if (selectedItem?.type === 'local_file') {
                      startPlayback(index, startOffset)
                    }
                  }}
                  onSelect={(index) => {
                    setReadingIndex(index)
                    if (isPlaying) {
                      startPlayback(index)
                    }
                  }}
                  paragraphRefs={paragraphRefs}
                />
              )}
            </div>
          )}
        </section>

        <aside className={`${focusMode ? 'hidden' : 'space-y-4 rounded-xl border border-orange-200 bg-white p-3'}`}>
          <div className="space-y-2 rounded-md border border-slate-200 p-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">Playback</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => startPlayback()}
                className="rounded bg-slate-900 px-2 py-1 text-xs text-white"
                disabled={!selectedDocument}
              >
                Play
              </button>
              <button type="button" onClick={pausePlayback} className="rounded border px-2 py-1 text-xs">
                Pause
              </button>
              <button type="button" onClick={resumePlayback} className="rounded border px-2 py-1 text-xs">
                Resume
              </button>
              <button
                type="button"
                onClick={continueFromCurrentPoint}
                className="rounded border px-2 py-1 text-xs"
              >
                Continue Here
              </button>
              <button
                type="button"
                onClick={resetBrowserTtsFromCurrentPoint}
                className="rounded border px-2 py-1 text-xs"
              >
                Reset Browser TTS
              </button>
              <button type="button" onClick={skipToChosenPoint} className="rounded border px-2 py-1 text-xs">
                Skip To...
              </button>
              <button type="button" onClick={stopPlayback} className="rounded border px-2 py-1 text-xs">
                Stop
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  moveToParagraph(currentParagraphIndex - 1, 0, isPlaying)
                }}
                className="rounded border px-2 py-1 text-xs"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => {
                  moveToParagraph(currentParagraphIndex + 1, 0, isPlaying)
                }}
                className="rounded border px-2 py-1 text-xs"
              >
                Next
              </button>
            </div>
            <p className="text-xs text-slate-600">
              State: {isPlaying ? (isPaused ? 'Paused' : 'Playing') : 'Stopped'}
            </p>
            {playbackDebug.length > 0 ? (
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Playback Debug</p>
                <div className="mt-1 space-y-1">
                  {playbackDebug.map((line) => (
                    <p key={line} className="text-[11px] text-slate-700">
                      {line}
                    </p>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">TTS Mode</label>
              <select
                value={settings?.tts.mode ?? 'browser'}
                onChange={(event) => {
                  if (!settings) {
                    return
                  }
                  updateSettingsTts({
                    ...settings.tts,
                    mode: event.target.value as TtsPreferences['mode'],
                  })
                }}
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="browser">Browser TTS</option>
                <option value="local">Local TTS Server</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">Speed Presets</label>
              <div className="flex flex-wrap gap-1">
                {SPEED_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      if (!settings) {
                        return
                      }
                      updateSettingsTts({
                        ...settings.tts,
                        speed: preset,
                      })
                    }}
                    className={`rounded px-2 py-1 text-xs ${
                      settings?.tts.speed === preset
                        ? 'bg-amber-200 text-slate-900'
                        : 'border border-slate-300 text-slate-700'
                    }`}
                  >
                    {preset.toFixed(1)}x
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">Fine Speed</label>
              <input
                type="range"
                min={0.5}
                max={2.0}
                step={0.1}
                value={settings?.tts.speed ?? 1}
                onChange={(event) => {
                  if (!settings) {
                    return
                  }
                  updateSettingsTts({
                    ...settings.tts,
                    speed: Number(event.target.value),
                  })
                }}
                className="w-full"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                void testLocalTts()
              }}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            >
              Test Local TTS
            </button>
            <button
              type="button"
              onClick={() => setShowTtsSetup(true)}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            >
              Local TTS Setup
            </button>
          </div>

          <div className="space-y-2 rounded-md border border-slate-200 p-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">OCR</p>
            <label className="block text-xs font-medium text-slate-700">Browser OCR (Image)</label>
            <input
              type="file"
              accept="image/*"
              onChange={(event) => {
                void onBrowserOcr(event.target.files?.[0] ?? null)
                event.target.value = ''
              }}
              className="block w-full text-xs"
            />
            <label className="block text-xs font-medium text-slate-700">Local OCR Server (Image)</label>
            <input
              type="file"
              accept="image/*"
              onChange={(event) => {
                void onLocalOcr(event.target.files?.[0] ?? null)
                event.target.value = ''
              }}
              className="block w-full text-xs"
            />
            {ocrProgress !== null ? (
              <p className="text-xs text-slate-600">Browser OCR progress: {(ocrProgress * 100).toFixed(0)}%</p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                void testLocalOcr()
              }}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            >
              Test Local OCR
            </button>
            <button
              type="button"
              onClick={() => setShowOcrSetup(true)}
              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
            >
              Local OCR Setup
            </button>
          </div>

          <div className="space-y-2 rounded-md border border-slate-200 p-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">Bookmarks / Checkpoints</p>
            <div className="max-h-72 space-y-2 overflow-auto">
              {checkpoints.map((checkpoint) => (
                <div key={checkpoint.checkpointId} className="rounded border border-slate-200 p-2 text-xs">
                  <p className="font-medium">{checkpoint.title}</p>
                  <p className="text-slate-600">{checkpoint.chapterTitle || 'No chapter'} </p>
                  <p className="text-slate-500">{checkpoint.textPreview}</p>
                  {checkpoint.note ? <p className="text-slate-700">Note: {checkpoint.note}</p> : null}
                  <div className="mt-1 flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => jumpToCheckpoint(checkpoint)}
                      className="rounded border px-2 py-0.5"
                    >
                      Jump
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void renameCheckpoint(checkpoint)
                      }}
                      className="rounded border px-2 py-0.5"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void editCheckpointNote(checkpoint)
                      }}
                      className="rounded border px-2 py-0.5"
                    >
                      Edit Note
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void removeCheckpoint(checkpoint.checkpointId)
                      }}
                      className="rounded border px-2 py-0.5"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
              {checkpoints.length === 0 ? <p className="text-xs text-slate-500">No checkpoints yet.</p> : null}
            </div>
          </div>

          <p className="rounded bg-slate-100 p-2 text-xs text-slate-700">{statusMessage}</p>
        </aside>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-orange-200 bg-white/95 px-3 py-2 backdrop-blur">
        <div className="mx-auto max-w-6xl space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-slate-600">Reading Session</p>
              <p className="truncate text-sm text-slate-900">
                {selectedItem?.name ?? 'No document selected'}
                {selectedDocument ? ` • Paragraph ${currentParagraphIndex + 1}/${Math.max(1, blockCount)}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => moveToParagraph(currentIndexRef.current - 1, 0, isPlaying)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
                disabled={!selectedDocument}
              >
                Prev
              </button>
              {!isPlaying || isPaused ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!isPlaying) {
                      startPlayback()
                      return
                    }
                    resumePlayback()
                  }}
                  className="rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                  disabled={!selectedDocument}
                >
                  {isPlaying ? 'Resume' : 'Play'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={pausePlayback}
                  className="rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                >
                  Pause
                </button>
              )}
              <button
                type="button"
                onClick={() => moveToParagraph(currentIndexRef.current + 1, 0, isPlaying)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
                disabled={!selectedDocument}
              >
                Next
              </button>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={Math.max(0, blockCount - 1)}
              step={1}
              value={Math.min(currentParagraphIndex, Math.max(0, blockCount - 1))}
              onChange={(event) => {
                moveToParagraph(Number(event.target.value), 0, isPlaying)
              }}
              className="h-2 w-full"
              disabled={!selectedDocument || blockCount === 0}
            />
            <div className="w-24 text-right text-[11px] text-slate-600">{playbackProgressPercent.toFixed(0)}%</div>
          </div>
        </div>
      </div>

      <SetupGuideModal title="Local TTS Setup" open={showTtsSetup} onClose={() => setShowTtsSetup(false)}>
        <p>
          Local TTS means text-to-speech runs on your own computer. The website talks only to localhost and keeps
          your documents local.
        </p>
        <p>Why use it: more voice options, potentially better quality, and local control.</p>
        <p className="font-semibold">Recommended TTS models</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Kokoro: recommended default for quality and speed.</li>
          <li>Piper: fast CPU fallback for low-resource systems.</li>
          <li>Coqui XTTS v2: advanced option with heavier hardware needs.</li>
        </ul>
        <p className="font-semibold">Platform tabs</p>
        <details>
          <summary>Mac</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`cd local-services/tts-server
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
pip install kokoro piper-tts
python server.py`}
          </pre>
        </details>
        <details>
          <summary>Windows (PowerShell)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`cd local-services/tts-server
py -3 -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
pip install kokoro piper-tts
python server.py`}
          </pre>
        </details>
        <details>
          <summary>Android (Termux)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`pkg update -y && pkg upgrade -y
pkg install -y python git
cd lorereader/local-services/tts-server
python -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
pip install kokoro piper-tts
python server.py`}
          </pre>
        </details>
        <details>
          <summary>iOS (iSH)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`apk update
apk add python3 py3-pip git
cd lorereader/local-services/tts-server
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
python server.py`}
          </pre>
        </details>
        <ol className="list-decimal space-y-1 pl-6">
          <li>In this app, set TTS mode to Local TTS Server.</li>
          <li>Click Test Local TTS.</li>
          <li>To stop the server, press Ctrl+C in your shell.</li>
        </ol>
        <p>
          Troubleshooting: confirm http://localhost:5050/health opens in your browser, and verify firewall rules
          allow localhost connections.
        </p>
      </SetupGuideModal>

      {/* TODO: Add native wrapper notes for Android and iOS local permissions when mobile support is added. */}
      <SetupGuideModal title="Local OCR Setup" open={showOcrSetup} onClose={() => setShowOcrSetup(false)}>
        <p>
          Browser OCR works without extra setup for many users, but Local OCR can be faster for large scanned PDFs
          and images.
        </p>
        <p>The app does not upload your files. Local OCR server runs only on your computer via localhost.</p>
        <p className="font-semibold">Recommended OCR engines</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Tesseract LSTM: recommended default for scanned books and documents.</li>
          <li>PaddleOCR: strong for receipts and mixed layout text.</li>
          <li>EasyOCR: lightweight fallback for quick setup.</li>
        </ul>
        <p className="font-semibold">Platform tabs</p>
        <details>
          <summary>Mac</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`brew install tesseract
cd local-services/ocr-server
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
pip install paddleocr easyocr
python server.py`}
          </pre>
        </details>
        <details>
          <summary>Windows (PowerShell)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`winget install UB-Mannheim.TesseractOCR
cd local-services/ocr-server
py -3 -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
pip install paddleocr easyocr
python server.py`}
          </pre>
        </details>
        <details>
          <summary>Android (Termux)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`pkg update -y && pkg upgrade -y
pkg install -y python git tesseract
cd lorereader/local-services/ocr-server
python -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
python server.py`}
          </pre>
        </details>
        <details>
          <summary>iOS (iSH)</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
{`apk update
apk add python3 py3-pip git tesseract-ocr
cd lorereader/local-services/ocr-server
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
python server.py`}
          </pre>
        </details>
        <ol className="list-decimal space-y-1 pl-6">
          <li>Click Test Local OCR in this app.</li>
          <li>To stop the server, press Ctrl+C in your shell.</li>
        </ol>
      </SetupGuideModal>
    </div>
  )
}

export default App
