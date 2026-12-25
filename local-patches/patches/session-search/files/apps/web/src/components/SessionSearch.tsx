/** Local patch: the way into the session search (the sidebar's row and ⌘⇧F). The panel's own code loads on first use. */
import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import type { Machine } from "../../../../packages/protocol/machines.ts";
import { lazyComponent } from "../lib/lazyChunk.ts";
import { fetchRecent, type FoundSession } from "../lib/sessionSearch.ts";
import { isMacPlatform } from "../lib/shortcutBindings.ts";
import { LazySurface } from "./LazySurface.tsx";
import "./SessionSearch.css";

const OPEN = "ovis-session-search";
const SessionSearchPanel = lazyComponent(() => import("./SessionSearchPanel.tsx").then((module) => module.SessionSearchPanel));

/** The list as last read, shown at once while it is read again. */
export const recentStore: { sessions: FoundSession[] | null; at: number; reading: Promise<FoundSession[]> | null; told: Set<(sessions: FoundSession[]) => void> } = { sessions: null, at: 0, reading: null, told: new Set() };
const keep = (sessions: FoundSession[]): FoundSession[] => { recentStore.sessions = sessions; for (const tell of recentStore.told) tell(sessions); return sessions; };
/** After a rename or a delete: the list at hand is right at once, and read again when it is next asked for. */
export function changeRecent(change: (sessions: readonly FoundSession[]) => FoundSession[]): void {
  recentStore.at = 0;
  if (recentStore.sessions) keep(change(recentStore.sessions));
}
export function readRecent(): Promise<FoundSession[]> {
  if (recentStore.reading) return recentStore.reading;
  if (recentStore.sessions && Date.now() - recentStore.at < 3_000) return Promise.resolve(recentStore.sessions);
  return recentStore.reading = fetchRecent(recentStore.sessions === null)
    .then((first) => { if (!first.stale) return first; keep(first.sessions); return fetchRecent(false).catch(() => first); })
    .then(({ sessions }) => { recentStore.at = Date.now(); return keep(sessions); }).finally(() => { recentStore.reading = null; });
}
const warm = (): void => { void SessionSearchPanel.preload().catch(() => {}); void readRecent().catch(() => {}); };

export function SessionSearchEntry({ watching = false }: { watching?: boolean | undefined }) {
  if (watching) return null;
  return <button type="button" className="ssearch-entry" onPointerEnter={warm} onPointerDown={warm} onClick={() => window.dispatchEvent(new Event(OPEN))}>
    <Search aria-hidden="true" /><span>搜索会话</span><kbd>{isMacPlatform() ? "⌘⇧F" : "Ctrl⇧F"}</kbd>
  </button>;
}

export interface SessionSearchHostProps {
  machines: readonly Machine[];
  watching: boolean;
  /** another surface (the palette) is over the panel */
  paused: boolean;
  onSelect: (paneId: string, view?: "terminal") => void;
  onStarted: (paneId: string) => void;
}
export function SessionSearchHost({ machines, watching, paused, onSelect, onStarted }: SessionSearchHostProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (watching) { setOpen(false); return; }
    const show = (): void => { warm(); setOpen(true); };
    const onKey = (event: KeyboardEvent): void => {
      const mod = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!mod || !event.shiftKey || event.altKey || event.key.toLowerCase() !== "f" || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      warm();
      setOpen((now) => !now);
    };
    // the PC's first read is its slowest: done once the page is at rest, not when the panel opens
    const early = recentStore.sessions === null ? window.setTimeout(() => void readRecent().catch(() => {}), 4_000) : undefined;
    window.addEventListener(OPEN, show);
    // before the terminal, which would take the keys
    window.addEventListener("keydown", onKey, true);
    return () => { window.clearTimeout(early); window.removeEventListener(OPEN, show); window.removeEventListener("keydown", onKey, true); };
  }, [watching]);
  if (!open) return null;
  const panes = machines.find((machine) => machine.id === "local")?.snapshot?.panes ?? [];
  return <LazySurface mode="sheet" label="搜索会话" onClose={close} resetKey="session-search">
    <SessionSearchPanel panes={panes} paused={paused} onClose={close} onSelect={onSelect} onStarted={onStarted} />
  </LazySurface>;
}
