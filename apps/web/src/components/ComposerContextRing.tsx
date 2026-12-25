import type { PaneContext } from "../../../../packages/protocol/protocol.ts";
import { formatTokens } from "../lib/compose.ts";
import { useT } from "../lib/i18n.ts";

/** [local patch: context-percent] The number is used, not remaining, of the reported window; 1M where the agent reports none. */
export function ContextRing({ context }: { readonly context: PaneContext }) {
  const t = useT();
  const limit = context.window !== null && context.window > 0 ? context.window : 1_000_000;
  const used = Math.max(0, Math.min(100, Math.round(context.used / limit * 100)));
  const detail = `${t("Context {percent}% left", { percent: 100 - used })} · ${t("{used} of {window} tokens", { used: formatTokens(context.used), window: formatTokens(limit) })}`;
  return <span className="composer-context flex-none text-xs tabular-nums text-text-dim" role="img" title={detail} aria-label={detail}>{used}%</span>;
}
