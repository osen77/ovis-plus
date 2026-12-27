import { useSyncExternalStore } from "react";
import { rememberedAgent } from "../components/AgentPicker.tsx";

/** One-press new tab: the New tab dialog's own launch, run unseen with the agent last started here. */
export interface QuickTab {
  /** nobody opened another pane since the press */
  still: () => boolean;
  /** the launch needs a person: the dialog is about to be drawn */
  onShown: () => void;
}

const LAST_AGENT_KEY = "ovis:quick-tab-agent";
const listeners = new Set<() => void>();
let busy: string | null = null;
const changed = (): void => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The last agent started from the dialog. A Shell started since does not change it. */
export function quickAgent(): string {
  let last = "";
  try { last = window.localStorage.getItem(LAST_AGENT_KEY) ?? ""; } catch { /* private mode */ }
  return last || rememberedAgent() || "claude";
}

export function rememberQuickAgent(kind: string): void {
  if (kind === "") return;
  try { window.localStorage.setItem(LAST_AGENT_KEY, kind); } catch { /* private mode */ }
  changed();
}

export const quickTabKey = (machineId: string, workspaceId: string): string => `${machineId}\n${workspaceId}`;
export const quickTabBusy = (): boolean => busy !== null;

/** Marks a workspace's one-press launch as running until the returned function is called. */
export function holdQuickTab(key: string): () => void {
  busy = key;
  changed();
  return () => { if (busy === key) { busy = null; changed(); } };
}

export const useQuickTabBusy = (): string | null => useSyncExternalStore(subscribe, () => busy, () => null);
export const useQuickAgent = (): string => useSyncExternalStore(subscribe, quickAgent, () => "claude");
