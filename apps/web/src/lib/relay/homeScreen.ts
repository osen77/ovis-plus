import { decodeOffer, encodeOffer, type RelayOffer } from "../../../../../packages/mux/relay-offer.ts";
import { linkManifest } from "./manifestLink.ts";
import { forgedOffer } from "./shellState.ts";

/**
 * [local patch: home-screen-pairing] A Home Screen icon that opens its PC without a second scan.
 *
 * iOS keeps an icon's storage apart from Safari's, so the pairing made in Safari is not there when the icon opens. The
 * paired Safari page asks its PC for a ticket (apps/host/services/access/device-home.ts) and puts it in the `start_url`
 * of the page's manifest, in the fragment, which no request carries. The icon's first open pairs a key of its own with it.
 *
 * iOS reads a page's manifest once per load, the first it finds, and never again. So the shell's index.html only names its
 * manifest (`rel="ovis-manifest"`, scripts/shell-build.ts) and manifestLink.ts links it: at once everywhere, except on a PC's
 * page in an iOS browser tab, where it waits for the ticket.
 */
const HOME_PREFIX = "#home=";
const TICKET = /^[A-Za-z0-9_-]{43}$/;
export const HOME_TICKET_PATH = "/api/relay/home";
/** The page renews its ticket this often while it is in view; the PC keeps one for an hour past its last renewal. */
export const RENEW_MS = 15 * 60_000;

/** The start address of an icon for the PC `offer` names: its scope, with the ticket and the PC's own offer in the fragment. */
export function homeAddress(offer: RelayOffer, ticket: string, origin: string): string {
  const { code: _code, admission: _admission, ...pc } = offer;
  const link = new URL(encodeOffer(pc, origin));
  return `${link.origin}${link.pathname}${HOME_PREFIX}${ticket}.${link.hash.slice("#offer=".length)}`;
}

/** The pairing an icon's start address carries, the ticket as its one-time code; null for any other address. */
export function homeOffer(url: string): RelayOffer | null {
  const parsed = new URL(url);
  if (!parsed.hash.startsWith(HOME_PREFIX)) return null;
  const [ticket = "", payload = "", ...rest] = parsed.hash.slice(HOME_PREFIX.length).split(".");
  if (!TICKET.test(ticket) || rest.length > 0) return null;
  try {
    const offer = decodeOffer(`${parsed.origin}${parsed.pathname}#offer=${payload}`);
    return offer === null || offer.code !== undefined || forgedOffer(offer) ? null : { ...offer, code: ticket };
  } catch { return null; }
}

/** The page's own manifest with an icon's start address, whole in a data: URL: nothing of the ticket is asked of a host. */
export function homeManifest(manifest: Record<string, unknown>, start: string, base: string): string {
  const scope = start.slice(0, start.indexOf("#"));
  const icons = Array.isArray(manifest["icons"]) ? manifest["icons"].map((icon: Record<string, unknown>) => ({ ...icon, src: new URL(String(icon["src"]), base).href })) : [];
  const { shortcuts: _shortcuts, screenshots: _screenshots, ...rest } = manifest;
  return `data:application/manifest+json,${encodeURIComponent(JSON.stringify({ ...rest, id: scope, scope, start_url: start, icons }))}`;
}

interface HomePorts {
  readonly page?: NonNullable<Parameters<typeof linkManifest>[0]>;
  readonly base?: string;
  readonly origin?: string;
  readonly readManifest?: (href: string) => Promise<Record<string, unknown>>;
  readonly visible?: () => boolean;
  readonly now?: () => number;
}

/**
 * Keeps the open PC page's icon ready to pair: a ticket, the manifest that carries it, and its renewal while the page is
 * in view. A PC that gives none (an older Ovis, one in an account, a device that only watches) leaves the page's own
 * manifest, and its icon pairs by a scan as before. Returns the check that renews a ticket that is due.
 */
export async function keepHomeTicket(transport: { fetch(url: string, init: RequestInit): Promise<Response> }, offer: RelayOffer, ports: HomePorts = {}): Promise<(() => Promise<void>) | null> {
  const page = ports.page ?? document, base = ports.base ?? document.baseURI, origin = ports.origin ?? window.location.origin;
  const readManifest = ports.readManifest ?? (async (href) => await (await fetch(href)).json() as Record<string, unknown>);
  const visible = ports.visible ?? (() => document.visibilityState === "visible"), now = ports.now ?? Date.now;
  const ask = async (renew: string | null): Promise<string | null> => {
    const response = await transport.fetch(HOME_TICKET_PATH, {
      method: "POST", headers: { "content-type": "application/json", "x-herdr-update": "1" }, body: JSON.stringify(renew === null ? {} : { renew }),
    });
    if (!response.ok) { await response.body?.cancel(); return null; }
    const answer = await response.json() as { ticket?: unknown };
    return typeof answer.ticket === "string" && TICKET.test(answer.ticket) ? answer.ticket : null;
  };
  let ticket: string;
  try {
    const href = new URL(page.querySelector('link[rel="ovis-manifest"]')?.getAttribute("href") ?? "manifest.webmanifest", base).href;
    const [given, manifest] = await Promise.all([ask(null), readManifest(href)]);
    if (given === null) { linkManifest(page); return null; }
    linkManifest(page, homeManifest(manifest, homeAddress(offer, given, origin), href));
    ticket = given;
  } catch (error) {
    linkManifest(page);
    console.warn("Ovis: the Home Screen icon will ask to pair again", error instanceof Error ? error.name : error);
    return null;
  }
  let renewed = now(), over = false;
  return async () => {
    if (over || !visible() || now() - renewed < RENEW_MS) return;
    const before = renewed;
    renewed = now();
    // another ticket in answer: this one was used or is over, and an icon added from this page keeps the address iOS read
    try { over = await ask(ticket) !== ticket; } catch { renewed = before; }
  };
}

/** keepHomeTicket for the page itself: its ticket is renewed each minute it is due, and as the page comes back into view. */
export async function readyHomeIcon(transport: Parameters<typeof keepHomeTicket>[0], offer: RelayOffer): Promise<void> {
  const renew = await keepHomeTicket(transport, offer);
  if (renew === null) return;
  setInterval(() => void renew(), 60_000);
  document.addEventListener("visibilitychange", () => void renew());
}
