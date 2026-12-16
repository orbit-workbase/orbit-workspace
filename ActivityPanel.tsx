import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import avatarImg from '../../assets/avatars/cool-beanie.webp'
import { useAutoHideScrollbar } from '../../hooks/useAutoHideScrollbar'
import {
  ActivityNavIcon,
  BackIcon,
  ChevronDownIcon,
  ContextNavIcon,
  GithubNavIcon,
  HistoryIcon,
  LinkIcon,
  MediaNavIcon,
  RingIcon,
} from './ActivityIcons'
import { describeEvent, eventDetails, formatWhen, type ActivityEvent } from './activityModel'
import type { GithubIntegration } from '../integrations/development/useGithubIntegration'
import type { RepoRequest } from '../integrations/development/GithubPanel'
import { GithubPanel } from '../integrations/development/GithubPanel'
import { githubFromEvents } from '../integrations/development/githubModel'
import type { PanelBlock, PanelRepo } from '../integrations/development/githubModel'
import styles from './ActivityPanel.module.css'

type TabId = 'activity' | 'context' | 'github' | 'media'
type CopyState = 'idle' | 'copied' | 'failed'

interface ActivityPanelProps {
  /** The project's id (a Supabase uuid). The GitHub tab loads its data by it. */
  projectId: string
    /** Which tab opens first. */
  initialTab?: 'activity' | 'context' | 'github' | 'media'
  projectTitle: string
  /** Oldest first, as stored. The panel shows newest first. */
  events: ActivityEvent[]
  currentVersion: number
  /** One-line summary of the canvas right now. */
  currentSummary: string
  onSaveVersion: () => void
  onClose: () => void
  integration?: GithubIntegration
  githubBlocks?: PanelBlock[]
  selectedBlockId?: string | null
  onSelectBlock?: (id: string | null) => void
  onConnect?: (blockId: string) => void
  repoRequest?: RepoRequest | null
  onRepoRequestHandled?: () => void
  onAssignRepo?: (blockId: string, repo: PanelRepo | null) => void
}

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/** Copies text. Falls back to a hidden textarea where the Clipboard API is blocked (e.g. non-HTTPS). */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const previous = document.activeElement as HTMLElement | null
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    } finally {
      previous?.focus?.()
    }
  }
}

export function ActivityPanel({
  projectId,
  initialTab,
  projectTitle,
  events,
  currentVersion,
  currentSummary,
  onSaveVersion,
  onClose,
  integration,
  githubBlocks,
  selectedBlockId,
  onSelectBlock,
  onConnect,
  repoRequest,
  onRepoRequestHandled,
  onAssignRepo,
}: ActivityPanelProps) {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'activity')
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set())
  const [copyState, setCopyState] = useState<CopyState>('idle')

  const panelRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const copyTimer = useRef<number | undefined>(undefined)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // same auto-hiding scrollbar as the Resources list
  useAutoHideScrollbar(contentRef)

  // focus the panel when it opens, give focus back when it closes; Esc closes it
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panelRef.current?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearTimeout(copyTimer.current)
      previous?.focus?.()
    }
  }, [])

  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const copyLink = async () => {
    const ok = await copyText(window.location.href)
    setCopyState(ok ? 'copied' : 'failed')
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 1600)
  }

  /* A version can only be saved when something happened since the last one.
     The automatic "project created" entry doesn't count as activity. */
  const lastSavedAt = events.reduce((idx, e, i) => (e.type === 'version_saved' ? i : idx), -1)
  const canSave = events.slice(lastSavedAt + 1).some((e) => e.type !== 'project_created')
  const saveHint = canSave
    ? 'Save the current canvas as a new version'
    : 'Nothing to save yet. Add, rename or remove a block first.'

  const handleSave = () => {
    if (canSave) onSaveVersion()
  }

  const newestFirst = [...events].reverse()

  const github = useMemo(() => githubFromEvents(events), [events])


  const nav = (id: TabId, label: string, icon: ReactNode) => (
    <button
      type="button"
      className={cx(styles.navItem, tab === id && styles.navActive)}
      aria-current={tab === id ? 'page' : undefined}
      onClick={() => setTab(id)}
    >
      <span className={styles.navIcon}>{icon}</span>
      <span>{label}</span>
      {tab === id && <span className={styles.navDot} aria-hidden="true" />}
    </button>
  )

  return (
    <>
      {/* dims the canvas behind the panel; clicking it closes the panel */}
      <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />

      <aside
        ref={panelRef}
        tabIndex={-1}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="Project workspace"
      >
        {/* ---------- left: navigation ---------- */}
        <nav className={styles.side} aria-label="Workspace sections">
          <button type="button" className={styles.back} onClick={onClose} aria-label="Close panel">
            <BackIcon />
          </button>

          <div className={styles.group}>
            {nav('activity', 'Activity', <ActivityNavIcon />)}
            {nav('context', 'Context', <ContextNavIcon />)}
          </div>

          <div className={styles.divider} />
          <p className={styles.sources}>Sources</p>

          <div className={styles.group}>
            {nav('github', 'Github', <GithubNavIcon />)}
            {nav('media', 'Media', <MediaNavIcon />)}
          </div>
        </nav>

        {/* ---------- right: content ---------- */}
        <section className={styles.main}>
          <header className={styles.header}>
            <span className={styles.chip}>Workspace</span>

            <div className={styles.headerRight}>
              <span className={styles.version}>
                <HistoryIcon />
                Version {currentVersion}
              </span>
              <span className={cx(styles.pill, styles.synced)}>
                <RingIcon />
                Synced
              </span>
              <span className={cx(styles.pill, styles.aligned)}>Aligned</span>

              <span className={styles.linkWrap}>
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={copyLink}
                  aria-label="Copy link to this project"
                  title="Copy link"
                >
                  <LinkIcon />
                </button>
                {copyState !== 'idle' && (
                  <span className={styles.copiedTip} role="status">
                    {copyState === 'copied' ? 'Link copied' : 'Couldn’t copy'}
                  </span>
                )}
              </span>
            </div>
          </header>

          <div className={styles.content} ref={contentRef}>
          {tab === 'github' && integration && (
            <GithubPanel
              projectId={projectId}
              workspace={github}
              integration={integration}
              blocks={githubBlocks}
              selectedBlockId={selectedBlockId ?? null}
              onSelectBlock={(id) => onSelectBlock?.(id)}
              onConnect={(id) => onConnect?.(id)}
              repoRequest={repoRequest}
              onRepoRequestHandled={onRepoRequestHandled}
              onAssignRepo={onAssignRepo}
            />
          )}

            {tab !== 'github' && (
              <h1 className={styles.title}>{tab === 'activity' ? projectTitle : TAB_TITLE[tab]}</h1>
            )}

            {tab !== 'activity' && tab !== 'github' && (
              <p className={styles.soon}>This section isn’t part of the demo yet.</p>
            )}

            {tab === 'activity' && (
              <ol className={styles.timeline}>
                {/* ---- current version ---- */}
                <li className={styles.entry}>
                  <div className={styles.row}>
                    <span className={styles.blueDot} aria-hidden="true" />
                    <span className={styles.current}>Current</span>
                    <span className={styles.sep} aria-hidden="true" />
                    <span className={styles.current}>Version {currentVersion}</span>
                  </div>

                  <div className={styles.brief}>
                    <span className={styles.thumb} aria-hidden="true" />
                    <div className={styles.briefText}>
                      <p className={styles.briefLabel}>Brief</p>
                      <p className={styles.briefTitle}>{projectTitle}</p>
                    </div>

                    {/* title lives on the wrapper so the hint also shows while the button is disabled */}
                    <span className={cx(styles.saveWrap, !canSave && styles.saveWrapOff)} title={saveHint}>
                      <button
                        type="button"
                        className={styles.save}
                        onClick={handleSave}
                        disabled={!canSave}
                      >
                        Save Version
                      </button>
                    </span>
                  </div>

                  <p className={styles.desc}>{currentSummary}</p>
                </li>

                {/* ---- history, newest first ---- */}
                {newestFirst.map((e, i) => {
                  const isVersion = e.type === 'version_saved'
                  const open = openIds.has(e.id)
                  const last = i === newestFirst.length - 1
                  return (
                    <li key={e.id} className={styles.entry}>
                      <div className={styles.row}>
                        {isVersion ? (
                          <span className={styles.iconMarker}>
                            <HistoryIcon />
                          </span>
                        ) : (
                          <img className={styles.avatar} src={avatarImg} alt="" draggable={false} />
                        )}

                        <span className={styles.name}>{isVersion ? `Version ${e.version}` : e.actor}</span>
                        <span className={styles.date}>{formatWhen(e.at)}</span>

                        {isVersion && (
                          <button type="button" className={styles.view} onClick={() => toggle(e.id)}>
                            View
                          </button>
                        )}

                        <button
                          type="button"
                          className={cx(styles.chevron, open && styles.chevronOpen)}
                          onClick={() => toggle(e.id)}
                          aria-expanded={open}
                          aria-label={open ? 'Hide details' : 'Show details'}
                        >
                          <ChevronDownIcon />
                        </button>
                      </div>

                      <p className={styles.desc}>
                        {describeEvent(e, projectTitle)}
                        {last && <span className={styles.endDot} aria-hidden="true" />}
                      </p>

                      {open && (
                        <dl className={styles.details}>
                          {eventDetails(e, projectTitle).map((d) => (
                            <div key={d.label} className={styles.detailRow}>
                              <dt>{d.label}</dt>
                              <dd>{d.value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        </section>
      </aside>
    </>
  )
}

const TAB_TITLE: Record<Exclude<TabId, 'activity'>, string> = {
  context: 'Context',
  github: 'Github',
  media: 'Media',
}