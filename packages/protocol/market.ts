/**
 * [local patch: skill-market] GET /api/market: the skills and MCP servers the ProtoHub this build signs in to offers,
 * each with its state on this PC. GET /api/market?offered=1 only says whether there is such a ProtoHub, asking nobody.
 * POST /api/market with a MarketChange installs or removes one and answers as GET does.
 */
export const MARKET_PATH = "/api/market";

export type MarketKind = "skill" | "mcp";

export interface MarketItem {
  id: string;
  title: string;
  description: string;
  /** `own`: an MCP server of the same name the person set up, which Ovis neither changes nor removes */
  state: "available" | "installed" | "outdated" | "own";
  /** a skill that is only on GitHub (https://github.com/<owner>/<name>): the page asks OMP to install it in a chat of its own */
  repo?: string;
  /** what the person must bring from the service, and the page that gives it */
  key?: { label: string; url: string; hint?: string };
}

export interface MarketResponse {
  offered: boolean;
  skills: MarketItem[];
  mcps: MarketItem[];
  /** the folders a skill goes into on this PC, for the agent that installs one */
  folders?: string[];
  /** after a change: the coding agents that did not take it, by name; OMP always did */
  missed?: string[];
}

export interface MarketChange {
  action: "install" | "remove";
  kind: MarketKind;
  id: string;
  key?: string;
}

export type MarketErrorCode = "signed_out" | "unreachable" | "gone" | "unsafe" | "taken" | "omp_missing" | "omp_config" | "key_needed" | "no_start" | "unwritable";
