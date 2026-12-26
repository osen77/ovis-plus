import { useMemo } from "react";
import { Bell, Blocks, Bot, Cpu, FlaskConical, Gauge, GitPullRequest, Info, Keyboard, Layers, MessageSquare, Palette, Server, ShieldCheck, SquareTerminal, type LucideIcon } from "lucide-react";

import type { SettingsPageId } from "./paletteSettings.ts";
import { useTouchPhone } from "../components/SettingsControls.tsx";
import { useMarketOffered } from "./market.ts";

export type SettingsPage = SettingsPageId;

/** The menu's groups, in order (T3 Code's settings sidebar): the first and the last go without a heading */
export type PageGroup = "general" | "agents" | "connections" | "more";

export const SETTINGS_PAGES: readonly { id: SettingsPage; icon: LucideIcon; group: PageGroup }[] = [
  { id: "appearance", icon: Palette, group: "general" },
  { id: "chat", icon: MessageSquare, group: "general" },
  { id: "terminal", icon: SquareTerminal, group: "general" },
  { id: "alerts", icon: Bell, group: "general" },
  { id: "shortcuts", icon: Keyboard, group: "general" },
  { id: "agents", icon: Bot, group: "agents" },
  { id: "market", icon: Blocks, group: "agents" },
  { id: "permissions", icon: ShieldCheck, group: "agents" },
  { id: "models", icon: Cpu, group: "agents" },
  { id: "usage", icon: Gauge, group: "agents" },
  { id: "runtime", icon: Layers, group: "connections" },
  { id: "environments", icon: Server, group: "connections" },
  { id: "github", icon: GitPullRequest, group: "connections" },
  { id: "experimental", icon: FlaskConical, group: "more" },
  { id: "about", icon: Info, group: "more" },
];

/** The pages this device lists: no Shortcuts on a phone, a Skill market only where there is one. */
export function useSettingsPages(): readonly { id: SettingsPage; icon: LucideIcon; group: PageGroup }[] {
  const phone = useTouchPhone();
  const market = useMarketOffered();
  return useMemo(() => SETTINGS_PAGES.filter(({ id }) => (id !== "shortcuts" || !phone) && (id !== "market" || market)), [phone, market]);
}
