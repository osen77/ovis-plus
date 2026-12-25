#!/bin/bash
# The composer's context ring becomes a plain number: used, not remaining, of the model's own window (1M where none is reported).
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
import re
from pathlib import Path

def once(s, old, new, label):
    if s.count(old) != 1:
        raise SystemExit(f"context-percent: expected one {label}, found {s.count(old)}")
    return s.replace(old, new, 1)

ring = Path("apps/web/src/components/ComposerContextRing.tsx")
s = ring.read_text()
# the file is replaced whole: only while the ring is all it gives to the others
once(s, "export function ContextRing({ context, pressable }: { readonly context: PaneContext; readonly pressable: boolean }) {\n", "", "ContextRing signature")
if len(re.findall(r"^export ", s, re.M)) != 1:
    raise SystemExit("context-percent: ComposerContextRing.tsx exports more than the ring")
status = Path("apps/web/src/components/ComposerStatus.tsx")
t = once(status.read_text(), "<ContextRing context={metadata.context} pressable={mobile} />", "<ContextRing context={metadata.context} />", "ContextRing use")

ring.write_text('''import type { PaneContext } from "../../../../packages/protocol/protocol.ts";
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
''')
status.write_text(t)
# its tests are of the ring's button and tooltip, which are gone
Path("apps/web/src/components/ComposerContextRing.test.tsx").unlink(missing_ok=True)
PY
