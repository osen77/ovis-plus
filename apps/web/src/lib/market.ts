/** [local patch: skill-market] The page's side of /api/market (packages/protocol/market.ts), always of the PC that serves the page. */
import { useEffect, useSyncExternalStore } from "react";
import { ApiError } from "@ovis/sdk/host";
import { MARKET_PATH, type MarketChange, type MarketErrorCode, type MarketResponse } from "../../../../packages/protocol/market.ts";
import { host } from "./host.ts";
import type { Translate } from "./i18n.ts";

export const fetchMarket = (): Promise<MarketResponse> => host.http.getJson<MarketResponse>(MARKET_PATH);
export const changeMarket = (change: MarketChange): Promise<MarketResponse> => host.http.postJson<MarketResponse>(MARKET_PATH, change);

let offered = false, asked = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Whether this PC's Ovis has a market: Settings lists the page only then. Asked again on the next mount while it is not known. */
export function useMarketOffered(): boolean {
  useEffect(() => {
    if (asked) return;
    asked = true;
    host.http.getJson<MarketResponse>(`${MARKET_PATH}?offered=1`).then((answer) => {
      offered = answer.offered === true;
      for (const listener of listeners) listener();
    }, () => { asked = false; });
  }, []);
  return useSyncExternalStore(subscribe, () => offered, () => false);
}

/** What went wrong, said to the person. `detail` is the path of what is in the way, where there is one. */
export function marketProblem(error: unknown, t: Translate): string {
  if (!(error instanceof ApiError)) return t("Couldn't reach the skill market. Try again.");
  const code = error.code as MarketErrorCode | null;
  switch (code) {
    case "signed_out": return t("Sign in to ProtoHub again to use the skill market.");
    case "unreachable": return t("Couldn't reach the skill market. Try again.");
    case "gone": return t("The skill market no longer has this one.");
    case "unsafe": return t("The download did not pass its check, so nothing was installed.");
    case "taken": return t("One with the same name is already here, so nothing was changed: {path}", { path: error.detail });
    case "omp_missing": return t("Install Oh My Pi first.");
    case "omp_config": return t("OMP's MCP settings could not be read, so nothing was changed: {path}", { path: error.detail });
    case "key_needed": return t("Check the key and paste it again.");
    case "no_start": return t("It did not start, so nothing was installed. Check the network and try again.");
    case "unwritable": case null: default: return error.detail;
  }
}
