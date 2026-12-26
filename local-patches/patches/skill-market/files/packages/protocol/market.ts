/**
 * [local patch: skill-market] GET /api/market: the skills and MCP servers the ProtoHub this build signs in to offers,
 * each with its state on this PC. GET /api/market?offered=1 only says whether there is such a ProtoHub, asking nobody.
 * POST /api/market with a MarketChange installs or removes one and answers as GET does. A server that wants a sign-in is
 * refused with `sign_in`, and installed when asked again with `signIn`, which waits for the person to allow it in this PC's browser.
 */
export const MARKET_PATH = "/api/market";

export type MarketKind = "skill" | "mcp";

/** The coding agents an MCP server can go into, each on its own; skills go to all of them at once. */
export type MarketAgentId = "omp" | "claude" | "codex";

export interface MarketItem {
  id: string;
  title: string;
  description: string;
  /** `outdated`: the market has another version. `own`: an MCP server of the same name the person set up, which Ovis neither changes nor removes */
  state: "available" | "installed" | "outdated" | "own";
  /** a skill that is only on GitHub (https://github.com/<owner>/<name>): the page asks OMP to install it in a chat of its own */
  repo?: string;
  /** which commit of `repo` to install, and what tells its skills from another's; neither while the market does not know */
  commit?: string;
  rev?: string;
  /** what the person must bring from the service, and the page that gives it; not where another agent here has it already */
  key?: { label: string; url: string; hint?: string };
}

export interface MarketAgent {
  id: MarketAgentId;
  name: string;
  mcps: MarketItem[];
  /** its settings, where they cannot be read: nothing is offered for it then */
  unreadable?: string;
}

export interface MarketResponse {
  offered: boolean;
  skills: MarketItem[];
  /** OMP, then the others this PC has */
  agents: MarketAgent[];
  /** the folders a skill goes into on this PC, and the one an older copy is kept in, for the agent that installs one */
  folders?: string[];
  backups?: string;
}

export interface MarketChange {
  /** `cancel`: the sign-in an install is waiting for */
  action: "install" | "remove" | "cancel";
  kind: MarketKind;
  id: string;
  /** for an MCP server; OMP where it is left out */
  agent?: MarketAgentId;
  key?: string;
  signIn?: boolean;
}

export type MarketErrorCode = "signed_out" | "unreachable" | "gone" | "unsafe" | "taken" | "omp_missing" | "agent_config" | "key_needed" | "sign_in" | "not_signed_in" | "omp_old" | "no_start" | "unwritable";
