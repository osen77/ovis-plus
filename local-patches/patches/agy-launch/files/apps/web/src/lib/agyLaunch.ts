import type { AgentModelChoice, AgentModels, AgentModelsMissing } from "../../../../packages/protocol/agent-models.ts";
import { MODEL_NAME } from "../../../../packages/protocol/launch-rules.ts";

export const LAST_AGY_LAUNCH_KEY = "ovis:new-session-agy-launch";
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AgyEffort = (typeof AGY_EFFORTS)[number];

export interface AgyModelOption {
  id: string;
  label: string;
  efforts: readonly AgyEffort[];
}

const EFFORT_ORDER: Readonly<Record<string, number>> = {
  low: 0,
  medium: 1,
  high: 2,
  xhigh: 3,
  max: 4,
};

const LEVELLED_LABEL = /^(.*\S)\s+\((low|medium|high|xhigh|max)\)$/iu;

type FetchAgentModels = (agent: string, signal: AbortSignal) => Promise<AgentModels | AgentModelsMissing | null>;

function isAgyEffort(value: unknown): value is AgyEffort {
  return typeof value === "string" && Object.hasOwn(EFFORT_ORDER, value);
}

/** The signed-in account's models, from Ovis' own list (`GET /api/agents/models?agent=agy`), one row per model. */
export async function fetchAgyModels(fetchList: FetchAgentModels): Promise<AgyModelOption[]> {
  const list = await fetchList("agy", AbortSignal.timeout(20_000));
  if (list === null || typeof list === "string") return [];
  return mergeAgyModels(list.models).filter(({ id }) => MODEL_NAME.test(id)).map(({ id, label, efforts }) => ({
    id, label, efforts: (efforts ?? []).map((level) => level.id).filter(isAgyEffort),
  }));
}

/**
 * `agy models` lists one row per model and level (`gemini-4-carbon-high`, `Gemini 4 Carbon (High)`). For a launch,
 * the rows of one model are one choice that carries the levels its rows list: `--model <base> --effort <level>`.
 * A row whose id and name do not both end in the same level stays as it is, with no level to choose.
 */
export function mergeAgyModels(listed: readonly AgentModelChoice[]): AgentModelChoice[] {
  const merged = new Map<string, { label: string; efforts: AgyEffort[] }>();
  for (const { id, label } of listed) {
    const [, name, tail] = LEVELLED_LABEL.exec(label) ?? [];
    const level = tail?.toLowerCase();
    const levelled = name !== undefined && isAgyEffort(level) && id.endsWith(`-${level}`);
    const base = levelled ? id.slice(0, -level.length - 1) : id;
    const model = merged.get(base) ?? { label: levelled ? name : label, efforts: [] };
    if (levelled && !model.efforts.includes(level)) model.efforts.push(level);
    merged.set(base, model);
  }
  return [...merged].map(([id, { label, efforts }]) => ({
    id, label, efforts: efforts.sort((a, b) => EFFORT_ORDER[a]! - EFFORT_ORDER[b]!).map((level) => ({ id: level, label: level })),
  }));
}

/** Read the last submitted Antigravity model and effort from localStorage. */
export function rememberedAgyLaunch(): { model: string; effort: string } {
  try {
    const raw = window.localStorage.getItem(LAST_AGY_LAUNCH_KEY);
    if (!raw) return { model: "", effort: "" };
    const parsed = JSON.parse(raw) as { model?: unknown; effort?: unknown };
    const model = typeof parsed.model === "string" && MODEL_NAME.test(parsed.model.trim()) ? parsed.model.trim() : "";
    const effort = isAgyEffort(parsed.effort) ? parsed.effort : "";
    return { model, effort };
  } catch {
    return { model: "", effort: "" };
  }
}

/** The remembered choice as launch fields: only what was picked, so a default set in Settings still fills the rest. */
export function rememberedAgySelection(): { model?: string; effort?: string } {
  const { model, effort } = rememberedAgyLaunch();
  return { ...(model !== "" && { model }), ...(effort !== "" && { effort }) };
}

/** Persist the submitted Antigravity model and effort for the next workspace/tab dialog. */
export function rememberAgyLaunch(model: string, effort: string): void {
  try {
    const cleanModel = MODEL_NAME.test(model.trim()) ? model.trim() : "";
    const cleanEffort = isAgyEffort(effort) ? effort : "";
    window.localStorage.setItem(LAST_AGY_LAUNCH_KEY, JSON.stringify({ model: cleanModel, effort: cleanEffort }));
  } catch {
    /* private mode: the choice simply is not remembered */
  }
}

const PAREN_EFFORT = /\s*\((?:low|medium|high|xhigh|max)\)\s*$/iu;
const ID_EFFORT = /-(?:low|medium|high|xhigh|max)$/iu;
const normalizeKey = (value: string): string => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Match a live metadata model name or id (e.g. "Gemini 4 Neon" or "gemini-4-neon-high") against the catalog. */
export function matchAgyModel(models: readonly AgyModelOption[], currentModel: string | null | undefined): AgyModelOption | null {
  const raw = currentModel?.trim() ?? "";
  if (raw === "") return null;
  const stripped = raw.replace(PAREN_EFFORT, "").replace(ID_EFFORT, "").trim();
  const lower = stripped.toLowerCase();
  const key = normalizeKey(stripped);
  for (const item of models) {
    if (item.id.toLowerCase() === lower || item.label.toLowerCase() === lower) return item;
  }
  for (const item of models) {
    if (normalizeKey(item.id) === key || normalizeKey(item.label) === key) return item;
  }
  return null;
}

/**
 * Build the in-session `/model` slash command for Antigravity CLI.
 * Preserves the current effort via `/model <id>-<effort>` when the target model supports it;
 * otherwise sends `/model <id>` so `agy` picks the model's own default effort.
 */
export function agyModelCommand(model: AgyModelOption, currentEffort?: string | null): { command: string; effort: AgyEffort | null } {
  if (!MODEL_NAME.test(model.id)) throw new Error("模型名称无效");
  const normalized = currentEffort?.trim().toLowerCase() ?? "";
  if (isAgyEffort(normalized) && model.efforts.includes(normalized)) {
    return { command: `/model ${model.id}-${normalized}`, effort: normalized };
  }
  return {
    command: `/model ${model.id}`,
    effort: model.efforts.length === 1 ? model.efforts[0]! : null,
  };
}

/** Build the in-session `/effort <level>` slash command for Antigravity CLI. */
export function agyEffortCommand(effort: string): string {
  const normalized = effort.trim().toLowerCase();
  if (!isAgyEffort(normalized)) throw new Error("Effort 档位无效");
  return `/effort ${normalized}`;
}
