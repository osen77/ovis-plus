/**
 * [local patch: skill-market] Settings › Skill market: skills and MCP servers from ProtoHub, installed with one press. A
 * skill that is only on GitHub is installed by OMP, in a chat of its own that opens in place of Settings.
 */
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, Plug } from "lucide-react";

import type { MarketChange, MarketItem, MarketKind, MarketResponse } from "../../../../packages/protocol/market.ts";
import { ExternalLink } from "../lib/externalLink.ts";
import { useT } from "../lib/i18n.ts";
import { useMachineSessions } from "../lib/machineSessionContext.tsx";
import { changeMarket, fetchMarket, installWithAgent, marketProblem } from "../lib/market.ts";
import { useSettings } from "../lib/settings.ts";
import { Segmented, SettingsBare, SettingsGroup, SettingsQuery, SettingsRow } from "./SettingsControls.tsx";
import { badgeClasses } from "./ui/Badge.tsx";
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
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [asking, setAsking] = useState<MarketItem | null>(null);
  const live = useRef(true);
  const load = (): void => {
    setProblem(null);
    fetchMarket().then((read) => { if (live.current) setMarket(read); }, (error: unknown) => { if (live.current) setProblem(marketProblem(error, t)); });
  };
  useEffect(() => { live.current = true; load(); return () => { live.current = false; }; }, []);

  const change = async (request: MarketChange): Promise<string | null> => {
    setBusy(request.id); setProblem(null); setSaid("");
    try {
      const next = await changeMarket(request);
      if (live.current) {
        setMarket(next);
        if (next.missed !== undefined) setProblem(t("It could not be changed in {agents}.", { agents: next.missed.join(", ") }));
        else if (request.action === "install") setSaid(t("Installed. New chats can use it."));
      }
      return null;
    } catch (error) { return marketProblem(error, t); }
    finally { if (live.current) setBusy(null); }
  };
  const withAgent = async (item: MarketItem & { repo: string }): Promise<void> => {
    setBusy(item.id); setProblem(null); setSaid("");
    try {
      const { paneId, started } = await installWithAgent(item, market?.folders ?? [], settings, sessions?.peek("local")?.connection ?? null, t);
      if (live.current) onOpenChat(paneId, started);
    } catch (error) { if (live.current) setProblem(error instanceof Error ? error.message : String(error)); }
    finally { if (live.current) setBusy(null); }
  };
  const install = (kind: MarketKind, item: MarketItem): void => {
    if (item.repo !== undefined) void withAgent({ ...item, repo: item.repo });
    else if (item.key !== undefined && item.state === "available") setAsking(item);
    else run({ action: "install", kind, id: item.id });
  };
  const run = (request: MarketChange): void => { void change(request).then((failed) => { if (live.current && failed !== null) setProblem(failed); }); };

  const rows = (of: MarketKind) => (of === "skill" ? market?.skills : market?.mcps)?.map((item) => (
    <SettingsRow key={`${of}:${item.id}`} icon={of === "skill" ? BookOpen : Plug} label={item.title} keywords={`${item.description} ${t("Skill market")}`}
      labelNode={<span className="flex flex-col gap-1 min-w-0 py-1">
        <span className="inline-flex flex-wrap items-center gap-2">{item.title}{item.repo !== undefined && <span className={badgeClasses()}>GitHub</span>}{item.state !== "available" && <span className={badgeClasses()}>{t("Installed")}</span>}</span>
        {item.description !== "" && <span className="text-xs font-normal text-text-dim whitespace-normal">{item.description}</span>}
      </span>}>
      {watching || item.state === "own" ? <span /> : <span className="flex flex-none gap-2">
        {item.state !== "installed" && <Button loading={busy === item.id} disabled={busy !== null} aria-label={`${item.state === "outdated" ? t("Update it") : t("Install")} ${item.title}`}
          onClick={() => install(of, item)}>{item.state === "outdated" ? t("Update it") : t("Install")}</Button>}
        {item.state !== "available" && <Button variant="ghost" disabled={busy !== null} aria-label={`${t("Remove")} ${item.title}`} onClick={() => run({ action: "remove", kind: of, id: item.id })}>{t("Remove")}</Button>}
      </span>}
    </SettingsRow>
  ));

  return (
    <SettingsBare.Provider value={true}>
      {!searching && <div className="flex"><Segmented label={t("Skill market")} value={kind} options={[{ value: "skill", label: t("Market skills") }, { value: "mcp", label: "MCP" }]} onChange={(to) => { setKind(to); setProblem(null); setSaid(""); }} /></div>}
      {problem !== null && <p className="settings-hint m-0 text-status-blocked [overflow-wrap:anywhere]" role="alert">{problem}</p>}
      {market === null ? problem === null ? <p className="settings-hint m-0" role="status">{t("Loading…")}</p> : <Button className="self-start" onClick={load}>{t("Try again")}</Button>
        : searching ? <SettingsGroup>{rows("skill")}{rows("mcp")}</SettingsGroup>
        : (kind === "skill" ? market.skills : market.mcps).length === 0 ? <p className="settings-hint m-0">{t("Nothing here yet.")}</p>
        : <SettingsGroup key={kind} section="market">{rows(kind)}</SettingsGroup>}
      <p className="settings-hint m-0 empty:hidden" role="status">{said}</p>
      {asking?.key !== undefined && <KeyDialog item={asking} ask={asking.key} onClose={() => setAsking(null)} onKey={(key) => change({ action: "install", kind: "mcp", id: asking.id, key })} />}
    </SettingsBare.Provider>
  );
}

/** The key goes to this PC's own coding agents' settings alone. A refusal keeps the dialog and what was typed. */
function KeyDialog({ item, ask, onClose, onKey }: { item: MarketItem; ask: NonNullable<MarketItem["key"]>; onClose: () => void; onKey: (key: string) => Promise<string | null> }) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (key.trim() === "" || pending) { field.current?.focus(); return; }
    setPending(true); setProblem(null);
    const failed = await onKey(key.trim());
    if (failed === null) return onClose();
    setPending(false); setProblem(failed);
  };
  return (
    <UiDialog open onClose={onClose} busy={pending} zIndex="z-[calc(var(--z-modal)+4)]" className="w-[min(100%,420px)]" initialFocus={field}>
      <form className="contents" onSubmit={(event) => void submit(event)}>
        <UiDialogHeader><UiDialogTitle>{t("Connect {name}", { name: item.title })}</UiDialogTitle></UiDialogHeader>
        <UiDialogBody>
          <div className="flex items-center justify-between gap-3 mb-1">
            <label className="text-meta font-medium text-text-dim" htmlFor="market-key">{ask.label}</label>
            <ExternalLink kind="link" className="settings-link text-meta" href={ask.url}>{t("Get one from {name}", { name: item.title })}</ExternalLink>
          </div>
          <Input ref={field} id="market-key" className="w-full" type="password" autoComplete="off" spellCheck={false} value={key} disabled={pending} aria-invalid={problem !== null || undefined} aria-describedby={ask.hint === undefined ? undefined : "market-key-hint"} onChange={(event) => setKey(event.target.value)} />
          {ask.hint !== undefined && <p id="market-key-hint" className="m-0 mt-2 text-meta text-text-dim">{ask.hint}</p>}
          {problem !== null && <p className="m-0 mt-2 text-xs text-status-blocked [overflow-wrap:anywhere]" role="alert">{problem}</p>}
        </UiDialogBody>
        <UiDialogFooter>
          <UiDialogClose render={<Button />} disabled={pending}>{t("Cancel")}</UiDialogClose>
          <Button type="submit" variant="primary" loading={pending}>{t("Connect")}</Button>
        </UiDialogFooter>
      </form>
    </UiDialog>
  );
}
