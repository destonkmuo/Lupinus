import { useEffect, useMemo, useRef, useState } from 'react'
import {
  newCardId,
  parseStudyChild,
  serializeFlashcards,
  shuffled,
  type FlashcardsChild,
  type Flashcard
} from '../study'
import { splitHidden } from '../subpages'
import { useAppStore } from '../store/appStore'
import { PlusIcon, TrashIcon } from './icons'

function useChildBody(noteId: string): string {
  const note = useAppStore((state) => state.notes.find((n) => n.id === noteId) ?? null)
  return splitHidden(note?.content ?? '').body
}

function updateFlashcards(
  noteId: string,
  mutate: (data: FlashcardsChild) => FlashcardsChild
): void {
  const state = useAppStore.getState()
  const current = state.notes.find((n) => n.id === noteId)
  if (!current) return
  const parsed = parseStudyChild(splitHidden(current.content).body)
  if (!parsed || parsed.type !== 'flashcards') return
  state.updateNote(noteId, {
    content: writeBodyPreservingHidden(current.content, serializeFlashcards(mutate(parsed)))
  })
}

function writeBodyPreservingHidden(full: string, body: string): string {
  const split = splitHidden(full)
  if (!split.hidden) return body
  return `${body.trimEnd()}\n\n---\n## Hidden\n${split.hidden.raw}`
}

/** Quizlet-style study + Learn mode + manual key/definition editor. */
export function FlashcardsChildView({ noteId }: { noteId: string }): React.JSX.Element {
  const body = useChildBody(noteId)
  const data = useMemo(() => parseStudyChild(body), [body]) as FlashcardsChild | null

  const [mode, setMode] = useState<'study' | 'learn' | 'edit'>('study')
  const [order, setOrder] = useState<string[]>([])
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [known, setKnown] = useState<Set<string>>(new Set())
  // Terms index stays hidden at the top of the page; scrolling down brings
  // it in (or immediately, when the page is too short to scroll).
  // Subscription only — state lands in callbacks, never the body.
  const [pastTop, setPastTop] = useState(false)
  const termsAnchorRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const scroller = termsAnchorRef.current?.closest('.note__scroll')
    if (!(scroller instanceof HTMLElement)) return
    const check = (): void => {
      const max = scroller.scrollHeight - scroller.clientHeight
      setPastTop(scroller.scrollTop > 40 || max <= 4)
    }
    const frame = requestAnimationFrame(check)
    scroller.addEventListener('scroll', check, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', check)
    }
  }, [mode])

  const nudgeTermsIntoView = (): void => {
    const scroller = termsAnchorRef.current?.closest('.note__scroll')
    if (scroller instanceof HTMLElement) {
      scroller.scrollBy({ top: 240, behavior: 'smooth' })
    }
  }

  // Fresh study position per child / card set (render-time adjustment).
  const [deckKey, setDeckKey] = useState<string>(noteId)
  const fingerprint = data ? `${noteId}:${data.cards.map((c) => c.id).join(',')}` : noteId
  if (deckKey !== fingerprint) {
    setDeckKey(fingerprint)
    setOrder((data?.cards ?? []).map((c) => c.id))
    setIndex(0)
    setFlipped(false)
    setKnown(new Set())
    setPastTop(false)
  }

  const cards = useMemo(() => {
    if (!data) return []
    const byId = new Map(data.cards.map((c) => [c.id, c]))
    const ids = order.length > 0 ? order : data.cards.map((c) => c.id)
    return ids.map((id) => byId.get(id)).filter((c): c is Flashcard => c !== undefined)
  }, [data, order])

  const current = cards[Math.min(index, Math.max(cards.length - 1, 0))] ?? null

  if (!data) return <p className="study__muted">This page is not valid flashcards JSON.</p>

  const shuffle = (): void => {
    setOrder(shuffled(data.cards.map((c) => c.id)))
    setIndex(0)
    setFlipped(false)
  }

  const mark = (id: string, knew: boolean): void => {
    setKnown((prev) => {
      const next = new Set(prev)
      if (knew) next.add(id)
      else next.delete(id)
      return next
    })
    setFlipped(false)
    setIndex((i) => Math.min(i + 1, Math.max(cards.length - 1, 0)))
  }

  return (
    <>
      <div className="study__tabs" role="tablist" aria-label="Flashcard mode">
        {(['study', 'learn', 'edit'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={`study__tab${mode === m ? ' is-active' : ''}`}
            onClick={() => setMode(m)}
          >
            {m === 'study' ? 'Study' : m === 'learn' ? 'Learn' : `Edit (${data.cards.length})`}
          </button>
        ))}
      </div>
      <input
        className="study__deck-desc"
        value={data.description}
        placeholder="Add a description…"
        aria-label="Set description"
        onChange={(e) => updateFlashcards(noteId, (d) => ({ ...d, description: e.target.value }))}
      />
      {mode === 'study' ? (
        <div className="cards">
          <div className="cards__progress" aria-label="Study progress">
            <span>
              {cards.length === 0 ? 0 : Math.min(index + 1, cards.length)} / {cards.length}
            </span>
            <span className="cards__bar" aria-hidden="true">
              <span
                className="cards__fill"
                style={{
                  width: `${cards.length === 0 ? 0 : Math.min(100, ((index + 1) / cards.length) * 100)}%`
                }}
              />
            </span>
            <span>{known.size} known</span>
            <button type="button" className="btn btn--ghost" onClick={shuffle}>
              Shuffle
            </button>
          </div>
          {current ? (
            <>
              <button
                type="button"
                className={`flashcard${flipped ? ' is-flipped' : ''}`}
                onClick={() => setFlipped((f) => !f)}
                aria-label={flipped ? 'Show term' : 'Show definition'}
              >
                <span className="flashcard__face flashcard__face--front" aria-hidden={flipped}>
                  <span className="flashcard__side">Term</span>
                  <span className="flashcard__text">{current.front || '(empty)'}</span>
                </span>
                <span className="flashcard__face flashcard__face--back" aria-hidden={!flipped}>
                  <span className="flashcard__side">Definition</span>
                  <span className="flashcard__text">{current.back || '(empty)'}</span>
                </span>
                <span className="flashcard__hint">Click to flip</span>
              </button>
              <div className="cards__actions">
                <div className="cards__nav">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={index <= 0}
                    onClick={() => {
                      setIndex((i) => Math.max(0, i - 1))
                      setFlipped(false)
                    }}
                  >
                    ‹ Prev
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={index >= cards.length - 1}
                    onClick={() => {
                      setIndex((i) => Math.min(cards.length - 1, i + 1))
                      setFlipped(false)
                    }}
                  >
                    Next ›
                  </button>
                </div>
                <div className="cards__judge">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => current && mark(current.id, false)}
                  >
                    Still learning
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => current && mark(current.id, true)}
                  >
                    Got it
                  </button>
                </div>
              </div>
              <div ref={termsAnchorRef} className="terms-list-anchor" aria-hidden="true" />
              {pastTop ? (
                <div className="terms-list">
                  <p className="terms-list__head">Terms in this set · {data.cards.length}</p>
                  <div className="terms-list__scroll">
                    <ol className="terms-list__items">
                      {data.cards.map((card, i) => (
                        <li key={card.id} className="terms-list__row">
                          <span className="terms-list__num">{i + 1}</span>
                          <span className="terms-list__term">{card.front || '(empty)'}</span>
                          <span className="terms-list__def">{card.back || '(empty)'}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="terms-scroll-cue"
                  onClick={nudgeTermsIntoView}
                  aria-label="Scroll down to see all terms"
                >
                  <span aria-hidden="true">Scroll for all {data.cards.length} terms</span>
                  <span className="terms-scroll-cue__chev" aria-hidden="true">
                    ⌄
                  </span>
                </button>
              )}
            </>
          ) : (
            <p className="study__muted">
              No cards yet — switch to Edit and add keys + definitions.
            </p>
          )}
        </div>
      ) : mode === 'learn' ? (
        <LearnChildView noteId={noteId} />
      ) : (
        <div className="cards__editor">
          {data.cards.map((card, i) => (
            <div key={card.id} className="cards__row">
              <span className="cards__num">{i + 1}</span>
              <input
                value={card.front}
                placeholder="Term / key"
                aria-label={`Term ${i + 1}`}
                onChange={(e) =>
                  updateFlashcards(noteId, (d) => ({
                    ...d,
                    cards: d.cards.map((c) =>
                      c.id === card.id ? { ...c, front: e.target.value } : c
                    )
                  }))
                }
              />
              <input
                value={card.back}
                placeholder="Definition"
                aria-label={`Definition ${i + 1}`}
                onChange={(e) =>
                  updateFlashcards(noteId, (d) => ({
                    ...d,
                    cards: d.cards.map((c) =>
                      c.id === card.id ? { ...c, back: e.target.value } : c
                    )
                  }))
                }
              />
              <button
                type="button"
                className="icon-btn icon-btn--danger"
                title="Remove card"
                aria-label={`Remove card ${i + 1}`}
                onClick={() =>
                  updateFlashcards(noteId, (d) => ({
                    ...d,
                    cards: d.cards.filter((c) => c.id !== card.id)
                  }))
                }
              >
                <TrashIcon size={13} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() =>
              updateFlashcards(noteId, (d) => ({
                ...d,
                cards: [...d.cards, { id: newCardId(), front: '', back: '' }]
              }))
            }
          >
            <PlusIcon size={14} /> Add card
          </button>
        </div>
      )}
    </>
  )
}

interface Question {
  cardId: string
  prompt: string
  answer: string
  options: string[]
}

function buildRound(cards: Flashcard[]): Question[] {
  return shuffled(cards).map((card) => {
    const distractors = shuffled(cards.filter((c) => c.id !== card.id))
      .slice(0, 3)
      .map((c) => c.back || '(empty)')
    return {
      cardId: card.id,
      prompt: card.front || '(empty)',
      answer: card.back || '(empty)',
      options: shuffled([card.back || '(empty)', ...distractors])
    }
  })
}

/** Quizlet Learn-style rounds over one child note. */
export function LearnChildView({ noteId }: { noteId: string }): React.JSX.Element {
  const body = useChildBody(noteId)
  const data = useMemo(() => parseStudyChild(body), [body]) as FlashcardsChild | null

  const [round, setRound] = useState<Question[]>([])
  const [pos, setPos] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [written, setWritten] = useState('')
  const [writtenMode, setWrittenMode] = useState(false)
  const [mastery, setMastery] = useState<Record<string, number>>({})

  const [learnKey, setLearnKey] = useState<string>(noteId)
  const fingerprint = data ? `${noteId}:${data.cards.map((c) => c.id).join(',')}` : noteId
  if (learnKey !== fingerprint) {
    setLearnKey(fingerprint)
    setRound(buildRound(data?.cards ?? []))
    setPos(0)
    setPicked(null)
    setWritten('')
    setMastery({})
  }

  const current = round[pos] ?? null
  const mastered = useMemo(() => Object.values(mastery).filter((v) => v >= 2).length, [mastery])
  const total = data?.cards.length ?? 0

  if (!data) return <p className="study__muted">This page is not valid flashcards JSON.</p>

  const answerChoice = (option: string): void => {
    if (!current || picked !== null) return
    setPicked(option)
    const correct = option === current.answer
    setMastery((prev) => ({
      ...prev,
      [current.cardId]: Math.max(0, (prev[current.cardId] ?? 0) + (correct ? 1 : -1))
    }))
  }

  const answerWritten = (): void => {
    if (!current || picked !== null) return
    const guess = written.trim().toLowerCase()
    const correct = guess === current.answer.trim().toLowerCase()
    setPicked(correct ? current.answer : `✕ ${written.trim() || '(empty)'}`)
    setMastery((prev) => ({
      ...prev,
      [current.cardId]: Math.max(0, (prev[current.cardId] ?? 0) + (correct ? 1 : -1))
    }))
  }

  const next = (): void => {
    setPicked(null)
    setWritten('')
    setPos((p) => Math.min(p + 1, Math.max(round.length - 1, 0)))
  }

  if (data.cards.length === 0) return <p className="study__muted">No terms yet.</p>

  return (
    <>
      <div className="cards__progress" aria-label="Learn progress">
        <span>
          Question {round.length === 0 ? 0 : Math.min(pos + 1, round.length)} / {round.length}
        </span>
        <span className="cards__bar" aria-hidden="true">
          <span
            className="cards__fill"
            style={{
              width: `${round.length === 0 ? 0 : Math.min(100, ((pos + 1) / round.length) * 100)}%`
            }}
          />
        </span>
        <span>
          {mastered} / {total} mastered
        </span>
        <label className="settings__check">
          <input
            type="checkbox"
            checked={writtenMode}
            onChange={(e) => {
              setWrittenMode(e.target.checked)
              setPicked(null)
              setWritten('')
            }}
          />
          Written
        </label>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => {
            setRound(buildRound(data.cards))
            setPos(0)
            setPicked(null)
            setWritten('')
          }}
        >
          Restart
        </button>
      </div>
      {current && (
        <section key={current.cardId} className="learn__card" aria-live="polite">
          <p className="learn__prompt">{current.prompt}</p>
          {!writtenMode ? (
            <div className="learn__options">
              {current.options.map((option, i) => {
                const isAnswer = option === current.answer
                const isPicked = option === picked
                const cls =
                  picked === null
                    ? ''
                    : isAnswer
                      ? ' is-correct'
                      : isPicked
                        ? ' is-wrong'
                        : ' is-dim'
                return (
                  <button
                    key={`${current.cardId}-${option}`}
                    type="button"
                    className={`learn__option${cls}`}
                    style={{ animationDelay: `${Math.min(i, 5) * 55}ms` }}
                    disabled={picked !== null}
                    onClick={() => answerChoice(option)}
                  >
                    {option}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="learn__written">
              <input
                value={written}
                placeholder="Type the definition…"
                aria-label="Type the definition"
                disabled={picked !== null}
                onChange={(e) => setWritten(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') answerWritten()
                }}
              />
              <button
                type="button"
                className="btn btn--primary"
                disabled={picked !== null}
                onClick={answerWritten}
              >
                Check
              </button>
            </div>
          )}
          {picked !== null && (
            <div className="learn__feedback">
              <span>{picked === current.answer ? 'Correct.' : `Answer: ${current.answer}`}</span>
              <button type="button" className="btn btn--primary" onClick={next}>
                {pos >= round.length - 1 ? 'Finish round' : 'Next'}
              </button>
            </div>
          )}
        </section>
      )}
    </>
  )
}

/** Quiz shell — blank on purpose. */
export function QuizChildView({ noteId }: { noteId: string }): React.JSX.Element {
  const body = useChildBody(noteId)
  const data = useMemo(() => parseStudyChild(body), [body])
  if (!data || data.type !== 'quiz') {
    return <p className="study__muted">This page is not valid quiz JSON.</p>
  }
  return (
    <div className="quiz__blank" role="status">
      <p className="quiz__blank-title">Quiz runner coming soon</p>
      <p className="study__muted">
        Blank shell linked as a child of its page. Lupinus will add question types, attempts, and
        grading here — the JSON shape stays <code>{'{"type":"quiz","questions":[]}'}</code>.
      </p>
      <ul className="quiz__todo">
        <li>Question bank (multiple choice / written / true-false)</li>
        <li>Attempts + scoring</li>
        <li>Link results back to the owning page</li>
      </ul>
    </div>
  )
}
