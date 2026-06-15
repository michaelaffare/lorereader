import type { MutableRefObject } from 'react'
import type { NormalizedBlock } from '../core/types'

interface ReaderParagraphsProps {
  blocks: NormalizedBlock[]
  currentIndex: number
  currentWordRange: { blockId: string; start: number; end: number } | null
  onWordSelect: (index: number, startOffset: number) => void
  onSelect: (index: number) => void
  paragraphRefs: MutableRefObject<Record<string, HTMLParagraphElement | null>>
}

interface WordToken {
  text: string
  start: number
  end: number
}

function tokenizeWords(text: string): WordToken[] {
  const words: WordToken[] = []
  const wordRegex = /\S+/g
  for (const match of text.matchAll(wordRegex)) {
    if (match.index === undefined) {
      continue
    }
    words.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    })
  }
  return words
}

export function ReaderParagraphs({
  blocks,
  currentIndex,
  currentWordRange,
  onWordSelect,
  onSelect,
  paragraphRefs,
}: ReaderParagraphsProps) {
  if (blocks.length === 0) {
    return <p className="text-sm text-slate-500">Import a supported file to start reading.</p>
  }

  return (
    <div className="space-y-3">
      {blocks.map((block, index) => {
        const isCurrentBlock = index === currentIndex
        const words = tokenizeWords(block.text)
        const highlightStart = currentWordRange?.blockId === block.id ? currentWordRange.start : null
        const highlightEnd = currentWordRange?.blockId === block.id ? currentWordRange.end : null

        return (
          <p
            key={block.id}
            ref={(node) => {
              paragraphRefs.current[block.id] = node
            }}
            onClick={() => onSelect(index)}
            className={`cursor-pointer rounded-md p-3 leading-relaxed transition ${
              isCurrentBlock ? 'bg-amber-100 ring-1 ring-amber-300' : 'bg-white hover:bg-slate-100'
            }`}
          >
            {words.length === 0
              ? block.text
              : words.map((word, wordIndex) => {
                  const prevEnd = wordIndex === 0 ? 0 : words[wordIndex - 1].end
                  const leading = block.text.slice(prevEnd, word.start)
                  const isHighlighted =
                    highlightStart !== null &&
                    highlightEnd !== null &&
                    word.start === highlightStart &&
                    word.end === highlightEnd

                  return (
                    <span key={`${block.id}-${word.start}`}>
                      {leading}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onWordSelect(index, word.start)
                        }}
                        className={`inline cursor-pointer border-none bg-transparent p-0 text-left leading-relaxed text-inherit ${
                          isHighlighted ? 'rounded bg-amber-300 px-1 font-semibold text-slate-900' : ''
                        }`}
                      >
                        {word.text}
                      </button>
                    </span>
                  )
                })}
            {words.length > 0 ? block.text.slice(words[words.length - 1].end) : ''}
          </p>
        )
      })}
    </div>
  )
}
