#!/bin/bash
# Antigravity (agy): one launch choice per model (its levels in the Effort field), the last launch remembered,
# `/model` and `/effort` from the chat's model label under classic herdr, and a custom statusLine
# (`Model (Effort) | ctx xx% | ...`) and context usage read for the chat. Launching with --model/--effort is upstream's own.
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def patch(file, pairs, imports=""):
    p = Path(file)
    s = p.read_text()
    for old, new, *count in pairs:
        want = count[0] if count else 1
        if s.count(old) != want:
            raise SystemExit(f"agy-launch: expected {want} of {old!r} in {file}, found {s.count(old)}")
        s = s.replace(old, new)
    p.write_text(imports + s)

# 1. Launch dialogs: `agy models` lists a row per level; offer one row per model, its levels as efforts.
patch("apps/web/src/lib/launchModels.ts", [(
    "  const models = (list?.models ?? []).filter(", "  const models = (agent === \"agy\" ? mergeAgyModels(list?.models ?? []) : list?.models ?? []).filter(",
)], 'import { mergeAgyModels } from "./agyLaunch.ts";\n')

patch("apps/web/src/lib/i18n.test.ts", [(
    'composer: ["components/Composer.tsx", ', 'composer: ["components/Composer.tsx", "components/AgyModelSelect.tsx", ',
)])

# 2. The last submitted model and effort fill the next dialog, over the default set in Settings.
patch("apps/web/src/lib/useLaunchAgent.ts", [(
    "  const draftSelection = { ...launchDefaults(kind, settings), ...edits };", "  const draftSelection = { ...launchDefaults(kind, settings), ...(kind === \"agy\" && rememberedAgySelection()), ...edits };",
)], 'import { rememberedAgySelection } from "./agyLaunch.ts";\n')
patch("apps/web/src/components/NewSessionDialog.tsx", [(
    "      rememberAgent(agentKind);\n", "      rememberAgent(agentKind);\n      if (agentKind === \"agy\") rememberAgyLaunch(agentLaunch.selection.model, agentLaunch.selection.effort);\n", 2,
)], 'import { rememberAgyLaunch } from "../lib/agyLaunch.ts";\n')

# 3. In-session `/model` and `/effort`. Ovis types them itself only through herdr-core: where it can
# (paneModel.state), its own picker stays.
patch("apps/web/src/components/PaneTerminal.tsx", [(
    "          onOpenHistory={historyOffered ? onOpenHistory : undefined}\n", """          onOpenHistory={historyOffered ? onOpenHistory : undefined}
          onAgySwitch={machineId === "local" && agent === "agy" ? async (command) => {
            if (paneRef.current !== paneId || observeRef.current || endedRef.current || heldRef.current) {
              throw new Error("当前会话未就绪，请稍后再试");
            }
            const sent = await submitComposerMessage(command, "immediate", undefined, false, undefined, undefined, true);
            if (!sent || !sent.ok || sent.pending || sent.unconfirmed) {
              throw new Error(sent && !sent.ok && sent.message ? sent.message : "切换未确认，请检查终端");
            }
            window.setTimeout(() => { if (paneRef.current === paneId) setChatRefresh((current) => current + 1); }, 450);
          } : undefined}
          agySwitchDisabled={answering !== null || heldByOpenQueue || peek !== null || !connected || held}
""",
)])
patch("apps/web/src/components/Composer.tsx", [(
    "  onOpenHistory?: (() => void) | undefined;\n", "  onOpenHistory?: (() => void) | undefined;\n  onAgySwitch?: ((command: string) => Promise<void>) | undefined;\n  agySwitchDisabled?: boolean;\n",
), (
    "  onOpenHistory,\n", "  onOpenHistory,\n  onAgySwitch,\n  agySwitchDisabled = false,\n",
), (
    "  const menuId = `composer-menu-${paneId}`;\n", """  const agyMenu = useAgyModelMenu(paneId, metadata?.model ?? null, metadata?.reasoning_effort ?? null, onAgySwitch, agySwitchDisabled || !connected || role !== "interact" || (agentStatus !== "idle" && agentStatus !== "done"), menuOpen || filesFailedShown, surfaceRef, setNote);
  const menuId = `composer-menu-${paneId}`;
""",
), (
    "        {/* mounted before anything settles:", """        <AgyModelMenu menu={agyMenu} />

        {/* mounted before anything settles:""",
), (
    "          metadata={metadata} mobile={mobile} usage={usageMeter}", "          agyMenu={agyMenu} metadata={metadata} mobile={mobile} usage={usageMeter}",
)], 'import { AgyModelMenu, useAgyModelMenu } from "./AgyModelSelect.tsx";\n')
patch("apps/web/src/components/ComposerStatus.tsx", [(
    "  paneModel: ReturnType<typeof usePaneModel>;\n", "  paneModel: ReturnType<typeof usePaneModel>;\n  agyMenu?: AgyModelMenuState;\n",
), (
    " metadata, mobile, usage: {", " agyMenu, metadata, mobile, usage: {",
), (
    "<span className={shownModel ? COMPOSER_PILL_CLS : COMPOSER_PILL_BARE_CLS}>", "<span className={shownModel || agyMenu?.displayModel ? COMPOSER_PILL_CLS : COMPOSER_PILL_BARE_CLS}>",
), (
    "{modelShown && <ModelSwitch control={paneModel}>{modelInner}</ModelSwitch>}",
    "{agyMenu?.ready && paneModel.state === null ? <AgyModelButtons menu={agyMenu} /> : modelShown && <ModelSwitch control={paneModel}>{modelInner}</ModelSwitch>}",
)], 'import { AgyModelButtons, type AgyModelMenuState } from "./AgyModelSelect.tsx";\n')

# 4. A custom statusLine drawn in place of Agy's own row names the model too, and ends an unused start screen.
patch("apps/host/agents/common/start-screen.ts", [(
    "  const footer = /^\\s*\\? for shortcuts(?:\\s|$)/u.test(last);\n", "  const footer = /^\\s*\\? for shortcuts(?:\\s|$)/u.test(last) || agyCustomStatusLine(last) !== null;\n",
), (
    "function agyScreen(lines: string[]): Screen {\n", """const AGY_CUSTOM_STATUS = /^\\s*(\\S(?:[^|]*\\S)?)\\s+\\|\\s+ctx\\s+\\d+%/u;
const AGY_CUSTOM_PAREN_EFFORT = /^(.*\\S)\\s+\\((none|minimal|extra-low|low|medium|high|xhigh|max)\\)$/iu;

/** What a custom `statusLine` of the form `Model (Effort) | ctx xx% | ...` names. */
function agyCustomStatusLine(line: string): Screen | null {
  const raw = AGY_CUSTOM_STATUS.exec(line)?.[1]?.trim();
  if (!raw) return null;
  const paren = AGY_CUSTOM_PAREN_EFFORT.exec(raw);
  return paren
    ? { model: paren[1]!.trim(), reasoning_effort: paren[2]!.toLowerCase() }
    : { model: raw, reasoning_effort: null };
}

function agyScreen(lines: string[]): Screen {
  const last = lines.filter((line) => line.trim() !== "").at(-1);
  return (last === undefined ? null : agyCustomStatusLine(last)) ?? agyOwnRow(lines);
}

function agyOwnRow(lines: string[]): Screen {
""",
)])

# 5. A session bound but not written yet, and one just launched, show the model their screen names;
# the store is read again after the screen, so another conversation's model is never shown.
patch("apps/host/panes/conversation.ts", [(
    "    return notBegun(error.source, `unwritten:${error.sessionId}`);\n", """    if (error.source === "agy-transcript") {
      const agyPane = snapshot.panes.find((pane) => pane.pane_id === paneId);
      const before = agyPane ? await resolveAgyStore(agyPane) : null;
      const read = before && before.session === error.sessionId ? await screenMetadata("agy-transcript") : null;
      const after = read !== null && agyPane ? await resolveAgyStore(agyPane) : null;
      return notBegun(error.source, `unwritten:${error.sessionId}`, read !== null && sameAgyStore(before!, after) ? read : undefined);
    }
    return notBegun(error.source, `unwritten:${error.sessionId}`);
""",
), (
    "    return await notBegun(launch.source, launch.historyId);\n", "    return await notBegun(launch.source, launch.historyId, launch.source === \"agy-transcript\" ? await screenMetadata(\"agy-transcript\") : undefined);\n",
)])

# 6. Context usage: `input_tokens + cache_read_tokens` of the last finished planner reply (shown by context-percent).
patch("apps/host/panes/transcript-pages.ts", [(
    "      const metadata = { ...read.metadata, model, reasoning_effort };\n", """      const context = projection.context_used !== null ? { used: projection.context_used, window: null } : read.metadata.context;
      const metadata = { ...read.metadata, model, reasoning_effort, ...(context !== undefined && { context }) };
""",
), (
    "        version: answerVersion(read.version, `${model}\\0${reasoning_effort}\\0${projection.activity}`),\n", "        version: answerVersion(read.version, `${model}\\0${reasoning_effort}\\0${projection.activity}\\0${context?.used ?? \"\"}`),\n",
)])
patch("apps/host/agents/agy/agy.ts", [(
    "compact?: true | undefined }\n", "compact?: true | undefined; context_used?: number | undefined }\n",
), (
    "model: string | null; reasoning_effort: string | null }\n", "model: string | null; reasoning_effort: string | null; context_used: number | null }\n",
), (
    "function stepModel(value: Record<string, unknown>): StepModel | undefined {\n", """function stepContextUsed(value: Record<string, unknown>): number | undefined {
  if (value.status !== "DONE" || value.type !== "PLANNER_RESPONSE") return undefined;
  const num = (v: unknown): number => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
  const used = num(value.input_tokens) + num(value.cache_read_tokens);
  return used > 0 ? used : undefined;
}

function stepModel(value: Record<string, unknown>): StepModel | undefined {
""",
), (
    "model: stepModel(value), compact });\n", "model: stepModel(value), compact, context_used: stepContextUsed(value) });\n",
), (
    "  let reasoning_effort: string | null = null;\n", "  let reasoning_effort: string | null = null;\n  let context_used: number | null = null;\n",
), (
    "    if (step.activity !== undefined) activity = step.activity;\n", "    if (step.activity !== undefined) activity = step.activity;\n    if (step.context_used !== undefined) context_used = step.context_used;\n",
), (
    "  return { segments, promptStarts, revision: index.revision, indices, activity, model, reasoning_effort };\n", "  return { segments, promptStarts, revision: index.revision, indices, activity, model, reasoning_effort, context_used };\n",
)])
PY
