import { LoaderCircle, Plus } from "lucide-react";
import { peekAgentKinds, prefetchAgentKinds } from "../lib/dialogCache.ts";
import { useMachineApi, useMachineId } from "../lib/machineContext.tsx";
import { quickTabKey, useQuickAgent, useQuickTabBusy } from "../lib/quickTab.ts";

export function QuickTabButton({ workspaceId, workspaceLabel, onPress }: { workspaceId: string; workspaceLabel: string; onPress: () => void }) {
  const machineId = useMachineId();
  const { fetchAgentKinds } = useMachineApi();
  const agent = useQuickAgent();
  const busy = useQuickTabBusy();
  const starting = busy === quickTabKey(machineId, workspaceId);
  const label = peekAgentKinds(machineId)?.find((kind) => kind.kind === agent)?.label ?? agent.charAt(0).toUpperCase() + agent.slice(1);
  const warm = (): void => {
    prefetchAgentKinds(machineId, fetchAgentKinds);
    void import("./NewSessionDialog.tsx").catch(() => {});
  };
  return <button type="button" className="sidebar-row-action quick-tab-button" title={`新建 ${label} 标签页`} aria-label={`在 ${workspaceLabel} 新建 ${label} 标签页`}
    aria-busy={starting} disabled={busy !== null} onPointerEnter={warm} onFocus={warm} onClick={onPress}>
    {starting ? <span className="setup-spin inline-flex" aria-hidden="true"><LoaderCircle /></span> : <Plus aria-hidden="true" />}
  </button>;
}
