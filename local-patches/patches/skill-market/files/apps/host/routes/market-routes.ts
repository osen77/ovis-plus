/** [local patch: skill-market] /api/market (packages/protocol/market.ts). A watching device's POST is refused before it gets here (permission-manager.ts). */
import { MARKET_PATH, type MarketChange, type MarketErrorCode, type MarketResponse } from "../../../packages/protocol/market.ts";
import { badRequest, jsonResponse, readJsonObject, setRequestRoute } from "../platform/http.ts";
import { cancelSignIn, changeMarket, MarketError, marketOffered, readMarket, type MarketPlaces } from "../services/market/market.ts";

const STATUS: Record<MarketErrorCode, number> = { signed_out: 409, unreachable: 502, gone: 404, unsafe: 502, taken: 409, omp_missing: 409, agent_config: 409, key_needed: 400, sign_in: 409, not_signed_in: 409, omp_old: 409, no_start: 502, unwritable: 500 };

export async function handleMarketRequest(request: Request, url: URL, places: () => MarketPlaces, holdOpen: (seconds: number) => void): Promise<Response | null> {
  if (url.pathname !== MARKET_PATH) return null;
  setRequestRoute(MARKET_PATH);
  if (request.method !== "GET" && request.method !== "POST") return badRequest("method_not_allowed", "use GET or POST");
  const at = places();
  if (request.method === "GET" && (url.searchParams.has("offered") || !marketOffered(at.env))) return jsonResponse({ offered: marketOffered(at.env), skills: [], agents: [] } satisfies MarketResponse);
  try {
    if (request.method === "GET") { holdOpen(60); return jsonResponse(await readMarket(at)); }
    const body = await readJsonObject<Partial<MarketChange>>(request);
    if (body instanceof Response) return body;
    const { action, kind, id, agent, key, signIn } = body;
    if (action === "cancel") { cancelSignIn(); holdOpen(60); return jsonResponse(await readMarket(at)); }
    if ((action !== "install" && action !== "remove") || (kind !== "skill" && kind !== "mcp") || typeof id !== "string" || (agent !== undefined && agent !== "omp" && agent !== "claude" && agent !== "codex") || (key !== undefined && typeof key !== "string")) return badRequest("invalid_change", "a change names an action, a kind and an id");
    // a first MCP server downloads its package, and a person takes a while to sign in
    holdOpen(240);
    return jsonResponse(await changeMarket(at, { action, kind, id, ...(agent === undefined ? {} : { agent }), ...(key === undefined ? {} : { key }), ...(signIn === true ? { signIn } : {}) }));
  } catch (error) {
    if (!(error instanceof MarketError)) throw error;
    return jsonResponse({ error: { code: error.code, message: error.message } }, STATUS[error.code]);
  }
}
