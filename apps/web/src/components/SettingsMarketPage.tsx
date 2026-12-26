/**
 * [local patch: skill-market] Settings › Skill market: skills and MCP servers from ProtoHub, installed with one press. An
 * MCP server goes into one coding agent at a time, OMP unless the person picks another this PC has; one that
 * wants a sign-in gets it in the PC's browser. A skill that is only on GitHub is installed by OMP, in a chat of its own that opens in
 * place of Settings. A link from ProtoHub (ovis://market) opens the page asking whether to install what it names.
 */
import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, Plug } from "lucide-react";

import type { MarketAgentId, MarketChange, MarketItem, MarketKind, MarketResponse } from "../../../../packages/protocol/market.ts";
import { ExternalLink } from "../lib/externalLink.ts";
import { useT } from "../lib/i18n.ts";
import { useMachineSessions } from "../lib/machineSessionContext.tsx";
import { changeMarket, fetchMarket, installWithAgent, marketProblem, marketWanted, onMarketWanted, takeWanted, useMarketUpdates, wantsSignIn } from "../lib/market.ts";
import { useSettings } from "../lib/settings.ts";
import { Segmented, SettingsBare, SettingsGroup, SettingsQuery, SettingsRow } from "./SettingsControls.tsx";
import { UiBadge } from "./ui/Badge.tsx";
import { Button } from "./ui/Button.tsx";
import { UiDialog, UiDialogBody, UiDialogClose, UiDialogFooter, UiDialogHeader, UiDialogTitle } from "./ui/Dialog.tsx";
import { Input } from "./ui/Field.tsx";

export function MarketPage({ watching, onOpenChat }: { watching: boolean; onOpenChat: (paneId: string, started: boolean) => void }) {
  const t = useT();
  const { settings } = useSettings();
  const sessions = useMachineSessions();
  const searching = useContext(SettingsQuery).length > 0;
  const [market, setMarket] = useState<MarketResponse | null>(null);
  const [kind, setKind] = useState<MarketKind>("skill");
  const [picked, setPicked] = useState<MarketAgentId>("omp");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [asking, setAsking] = useState<{ kind: MarketKind; id: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const canceled = useRef(false);
  const live = useRef(true);
  const load = (): void => {
    setProblem(null);
    fetchMarket().then((read) => { if (live.current) setMarket(read); }, (error: unknown) => { if (live.current) setProblem(marketProblem(error, t)); });
  };
  useEffect(() => {
    live.current = true;
    if (!marketWanted()) load();
    const stop = onMarketWanted(() => {
      const item = takeWanted();
      if (item === null) return;
      setProblem(null); setSaid("");
      fetchMarket().then((read) => {
        if (!live.current) return;
        setMarket(read); setKind(item.kind);
        const there = item.kind === "skill" ? read.skills : read.agents.flatMap(({ mcps }) => mcps);
        if (there.some(({ id }) => id === item.id)) setAsking(item); else setProblem(t("The skill market no longer has this one."));
      }, (error: unknown) => { if (live.current) setProblem(marketProblem(error, t)); });
    });
    return () => { live.current = false; stop(); };
  }, []);

  const change = async (request: MarketChange): Promise<void> => {
    setBusy(request.id); clear(); canceled.current = false;
    try {
      let next: MarketResponse;
      try { next = await changeMarket(request); }
      catch (error) {
        if (!wantsSignIn(error) || !live.current) throw error;
        setAsking({ kind: request.kind, id: request.id }); setSigning(true);
        next = await changeMarket({ ...request, signIn: true });
      }
      if (!live.current) return;
      setMarket(next); setAsking(null);
      if (request.action === "install") setSaid(t("Installed. New chats can use it."));
    } catch (error) { if (live.current && !canceled.current) setProblem(marketProblem(error, t)); }
    finally { if (live.current) { setBusy(null); setSigning(false); } }
  };
  const close = (): void => {
    if (signing && asking !== null) { canceled.current = true; void changeMarket({ action: "cancel", ...asking }).catch(() => undefined); }
    setAsking(null); setProblem(null);
  };
  const withAgent = async (item: MarketItem & { repo: string }): Promise<void> => {
    setBusy(item.id); setProblem(null); setSaid("");
    try {
      const { paneId, started } = await installWithAgent(item, market ?? {}, settings, sessions?.peek("local")?.connection ?? null, t);
      if (live.current) onOpenChat(paneId, started);
    } catch (error) { if (live.current) setProblem(error instanceof Error ? error.message : String(error)); }
    finally { if (live.current) setBusy(null); }
  };
  const install = (kind: MarketKind, item: MarketItem): void => {
    if (item.repo !== undefined) void withAgent({ ...item, repo: item.repo });
    else if (item.key !== undefined) { clear(); setAsking({ kind, id: item.id }); }
    else void change(asked("install", kind, item.id));
  };
  const agent = market?.agents.find(({ id }) => id === picked) ?? market?.agents[0];
  const asked = (action: MarketChange["action"], of: MarketKind, id: string): MarketChange => ({ action, kind: of, id, ...(of === "mcp" && agent !== undefined ? { agent: agent.id } : {}) });
  const clear = (): void => { setProblem(null); setSaid(""); };
  const shown = asking === null ? undefined : (asking.kind === "skill" ? market?.skills : agent?.mcps)?.find(({ id }) => id === asking.id);

  const rows = (of: MarketKind) => (of === "skill" ? market?.skills : agent?.mcps)?.map((item) => (
    <SettingsRow key={`${of}:${item.id}`} icon={of === "skill" ? BookOpen : Plug} label={item.title} keywords={`${item.description} ${t("Skill market")}`}
      labelNode={<span className="flex flex-col gap-1 min-w-0 py-1">
        <span className="inline-flex flex-wrap items-center gap-2">{item.title}{item.repo !== undefined && <UiBadge>GitHub</UiBadge>}{item.state !== "available" && <UiBadge tone={item.state === "outdated" ? "accent" : "neutral"}>{item.state === "outdated" ? t("Update available") : t("Installed")}</UiBadge>}</span>
        {item.description !== "" && <span className="text-xs font-normal text-text-dim whitespace-normal">{item.description}</span>}
      </span>}>
      {watching || item.state === "own" ? <span /> : <span className="flex flex-none gap-2">
        {item.state !== "installed" && <Button loading={busy === item.id} disabled={busy !== null} aria-label={`${item.state === "outdated" ? t("Update it") : t("Install")} ${item.title}`}
          onClick={() => install(of, item)}>{item.state === "outdated" ? t("Update it") : t("Install")}</Button>}
        {item.state !== "available" && <Button variant="ghost" disabled={busy !== null} aria-label={`${t("Remove")} ${item.title}`} onClick={() => void change(asked("remove", of, item.id))}>{t("Remove")}</Button>}
      </span>}
    </SettingsRow>
  ));

  const agents = market !== null && market.agents.length > 1 && agent !== undefined ? <Segmented label={t("Install in")} value={agent.id} disabled={busy !== null}
    options={market.agents.map(({ id, name }) => ({ value: id, label: name }))} onChange={(to) => { setPicked(to); clear(); }} /> : null;
  return (
    <SettingsBare.Provider value={true}>
      {!searching && <div className="flex flex-wrap items-center justify-between gap-3"><Segmented label={t("Skill market")} value={kind} options={[{ value: "skill", label: t("Market skills") }, { value: "mcp", label: "MCP" }]} onChange={(to) => { setKind(to); clear(); }} />
        {kind === "mcp" && agents}</div>}
      {problem !== null && asking === null && <p className="settings-hint m-0 text-status-blocked [overflow-wrap:anywhere]" role="alert">{problem}</p>}
      {market === null ? problem === null ? <p className="settings-hint m-0" role="status">{t("Loading…")}</p> : <Button className="self-start" onClick={load}>{t("Try again")}</Button>
        : searching ? <SettingsGroup>{rows("skill")}{rows("mcp")}</SettingsGroup>
        : kind === "mcp" && agent?.unreadable !== undefined ? <p className="settings-hint m-0 [overflow-wrap:anywhere]">{t("The MCP settings could not be read, so nothing was changed: {path}", { path: agent.unreadable })}</p>
        : (kind === "skill" ? market.skills : agent?.mcps ?? []).length === 0 ? <p className="settings-hint m-0">{t("Nothing here yet.")}</p>
        : <SettingsGroup key={kind === "mcp" ? agent?.id : kind} section="market">{rows(kind)}</SettingsGroup>}
      <p className="settings-hint m-0 empty:hidden" role="status">{said}</p>
      {asking !== null && market !== null && <InstallDialog key={`${asking.kind}:${asking.id}:${agent?.id}`} item={shown} agents={asking.kind === "mcp" ? agents : null} watching={watching} pending={busy !== null} signing={signing} problem={problem} onClose={close}
        onInstall={(key) => {
          if (shown?.repo !== undefined) { setAsking(null); void withAgent({ ...shown, repo: shown.repo }); }
          else void change({ ...asked("install", asking.kind, asking.id), ...(key === "" ? {} : { key }) });
        }} />}
    </SettingsBare.Provider>
  );
}

/** The market's row in the list of Settings pages. */
export function MarketUpdates() {
  const t = useT();
  const updates = useMarketUpdates();
  return updates === 0 ? null : <UiBadge tone="accent" size="compact" title={t("Update available")}>{updates}</UiBadge>;
}

/**
 * What an install asks of the person: a key, which goes to this PC's own agents' settings alone, or to allow it in the
 * PC's browser; and, for one a link named, whether to install it at all. `item`: as the picked agent has it.
 */
function InstallDialog({ item, agents, watching, pending, signing, problem, onClose, onInstall }: { item: MarketItem | undefined; agents: ReactNode; watching: boolean; pending: boolean; signing: boolean; problem: string | null; onClose: () => void; onInstall: (key: string) => void }) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState("");
  const can = item !== undefined && !watching && (item.state === "available" || item.state === "outdated");
  const ask = can && !signing ? item.key : undefined;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!can || pending) return;
    if (ask !== undefined && key.trim() === "") { field.current?.focus(); return; }
    onInstall(key.trim());
  };
  return (
    <UiDialog open onClose={onClose} busy={pending && !signing} zIndex="z-[calc(var(--z-modal)+4)]" className="w-[min(100%,420px)]" {...(ask === undefined ? {} : { initialFocus: field })}>
      <form className="contents" onSubmit={submit}>
        <UiDialogHeader><UiDialogTitle>{t("Install")} {item?.title}</UiDialogTitle></UiDialogHeader>
        <UiDialogBody className="flex flex-col gap-3">
          {signing ? <p className="m-0" role="status">{t("Press Allow in the browser on your PC. It installs by itself then.")}</p> : <>
            {item?.description !== "" && <p className="m-0 text-text-dim">{item?.description}</p>}
            {agents !== null && <div className="flex">{agents}</div>}
            {item !== undefined && !can && <p className="m-0" role="status">{t("Installed")}</p>}
          </>}
          {ask !== undefined && <div>
            <div className="flex items-center justify-between gap-3 mb-1">
              <label className="text-meta font-medium text-text-dim" htmlFor="market-key">{ask.label}</label>
              <ExternalLink kind="link" className="settings-link text-meta" href={ask.url}>{t("Get one from {name}", { name: item?.title ?? "" })}</ExternalLink>
            </div>
            <Input ref={field} id="market-key" className="w-full" type="password" autoComplete="off" spellCheck={false} value={key} disabled={pending} aria-invalid={problem !== null || undefined} aria-describedby={ask.hint === undefined ? undefined : "market-key-hint"} onChange={(event) => setKey(event.target.value)} />
            {ask.hint !== undefined && <p id="market-key-hint" className="m-0 mt-2 text-meta text-text-dim">{ask.hint}</p>}
          </div>}
          {problem !== null && <p className="m-0 text-xs text-status-blocked [overflow-wrap:anywhere]" role="alert">{problem}</p>}
        </UiDialogBody>
        <UiDialogFooter>
          <UiDialogClose render={<Button />} disabled={pending && !signing}>{can ? t("Cancel") : t("Close")}</UiDialogClose>
          {can && <Button type="submit" variant="primary" loading={pending}>{item.state === "outdated" ? t("Update it") : t("Install")}</Button>}
        </UiDialogFooter>
      </form>
    </UiDialog>
  );
}
