/** [local patch: home-screen-pairing] The address an icon opens at, the manifest that names it, and when the page links it. */
import { describe, expect, it, spyOn } from "bun:test";
import { encodeOffer, type RelayOffer } from "../../../../../packages/mux/relay-offer.ts";
import { exportPublicKey, generateKeyPair } from "../../../../../packages/mux/relay-e2ee.ts";
import { deriveServerId } from "../../../../../packages/crypto/relay-server-proof.ts";
import { reloadAddress, takeEntryUrl } from "./boot.ts";
import { homeAddress, homeOffer, keepHomeTicket, RENEW_MS } from "./homeScreen.ts";
import { linkManifest, manifestWaits } from "./manifestLink.ts";
import { offerDigest } from "./shellState.ts";

const APP = "https://phone.example:18443";
const TICKET = "t".repeat(42) + "_", OTHER = "o".repeat(43);
const offerFor = (): RelayOffer => {
  const { publicKey } = generateKeyPair();
  return { v: 1, server_id: deriveServerId(publicKey), server_public_key: exportPublicKey(publicKey), relay: "wss://relay.example:18443", name: "书房的 Mac" };
};
const MANIFEST = { name: "Ovis", id: "./", start_url: "./", scope: "./", display: "standalone", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }], shortcuts: [{ url: "/x" }] };

function fakePage() {
  const links: { rel: string; href: string; crossOrigin?: string }[] = [{ rel: "ovis-manifest", href: "manifest.webmanifest?v=2" }];
  const page = {
    querySelector: (query: string) => { const found = links.find((link) => query === `link[rel="${link.rel}"]`); return found ? { ...found, getAttribute: () => found.href } : null; },
    createElement: () => ({ rel: "", href: "" }),
    head: { append: (link: { rel: string; href: string }) => { links.push(link); } },
  } as unknown as Pick<Document, "querySelector" | "createElement" | "head">;
  return { page, linked: () => links.filter((link) => link.rel === "manifest") };
}

describe("an icon's start address", () => {
  it("is the PC's own page, with the ticket and the PC to pair with after the #", () => {
    const offer = offerFor();
    const address = homeAddress({ ...offer, code: "123456", admission: 1 }, TICKET, APP);
    expect(address.startsWith(`${APP}/s/${offer.server_id}/#home=${TICKET}.`)).toBe(true);
    expect(homeOffer(address)).toEqual({ ...offer, code: TICKET });
  });

  it("pairs with nothing but a whole ticket for the PC the page is of, whose key is that PC's", () => {
    const offer = offerFor(), other = offerFor(), address = homeAddress(offer, TICKET, APP);
    const forged = encodeOffer({ ...offer, server_public_key: other.server_public_key }, APP).split("#offer=")[1];
    for (const url of [
      `${APP}/s/${offer.server_id}/`, encodeOffer({ ...offer, code: "123456" }, APP), address.replace(TICKET, "short"), address.replace(offer.server_id, other.server_id),
      address.slice(0, address.indexOf(".", APP.length)), `${address}.x`, `${APP}/s/${offer.server_id}/#home=${TICKET}.${forged}`,
      `${APP}/s/${offer.server_id}/#home=${TICKET}.${encodeOffer({ ...offer, code: "123456" }, APP).split("#offer=")[1]}`,
    ]) expect(homeOffer(url)).toBeNull();
  });

  it("leaves the address bar as the shell reads it, and comes back for a reload whose code never loaded", () => {
    const address = homeAddress(offerFor(), TICKET, APP), { href, pathname, search, hash } = new URL(address);
    const shown: string[] = [];
    expect(takeEntryUrl({ location: { href, pathname, search, hash }, history: { replaceState: (_data, _unused, url) => { shown.push(url); } } })).toBe(address);
    expect(shown).toEqual([pathname]);
    expect(reloadAddress(address, false)).toBe(pathname + hash);
  });

  it("names its attempt apart from every other ticket's", () => {
    const offer = offerFor();
    expect(offerDigest({ ...offer, code: TICKET })).not.toBe(offerDigest({ ...offer, code: OTHER }));
  });
});

describe("the page's manifest", () => {
  it("waits only on a PC's page in an iOS browser tab", () => {
    const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", maxTouchPoints: 5 }, pc = `/s/${"0".repeat(32)}/`;
    expect(manifestWaits(pc, iphone)).toBe(true);
    expect(manifestWaits(pc, { ...iphone, standalone: true })).toBe(false);
    expect(manifestWaits("/", iphone)).toBe(false);
    expect(manifestWaits(pc, { userAgent: "Mozilla/5.0 (Linux; Android 16)", maxTouchPoints: 5 })).toBe(false);
  });

  it("is linked once, as the page names it", () => {
    const { page, linked } = fakePage();
    linkManifest(page);
    linkManifest(page, "data:late");
    expect(linked()).toEqual([{ rel: "manifest", href: "manifest.webmanifest?v=2", crossOrigin: "use-credentials" }]);
  });
});

describe("keeping an icon's ticket", () => {
  const keep = async (answers: (() => Response)[]) => {
    const { page, linked } = fakePage(), offer = offerFor(), asked: unknown[] = [];
    let now = 1_000_000, visible = true;
    const renew = await keepHomeTicket({ fetch: async (url, init) => { asked.push([url, JSON.parse(init.body as string)]); return (answers.shift() ?? (() => { throw new TypeError("down"); }))(); } }, offer,
      { page, base: `${APP}/s/${offer.server_id}/`, origin: APP, readManifest: async () => MANIFEST, visible: () => visible, now: () => now });
    return { offer, linked, asked, renew, later: (ms: number) => { now += ms; }, hide: () => { visible = false; }, show: () => { visible = true; } };
  };
  const gives = (ticket: string) => () => Response.json({ ticket, expires_at: "" });

  it("links the page's manifest with the icon's address, and asks no host for it", async () => {
    const { offer, linked, asked } = await keep([gives(TICKET)]);
    expect(asked).toEqual([["/api/relay/home", {}]]);
    expect(linked()).toHaveLength(1);
    const href = linked()[0]!.href;
    expect(href.startsWith("data:application/manifest+json,")).toBe(true);
    const scope = `${APP}/s/${offer.server_id}/`;
    expect(JSON.parse(decodeURIComponent(href.slice(href.indexOf(",") + 1)))).toEqual({
      name: "Ovis", display: "standalone", id: scope, scope, start_url: homeAddress(offer, TICKET, APP), icons: [{ src: `${APP}/icons/icon-192.png`, sizes: "192x192" }],
    });
  });

  it("falls back to the page's own manifest with a PC that gives none, or that did not answer", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const answers of [[() => new Response("{}", { status: 403 })], [() => Response.json({ ticket: "123456" })], []]) {
        const { linked, renew } = await keep(answers);
        expect(renew).toBeNull();
        expect(linked()).toMatchObject([{ href: "manifest.webmanifest?v=2" }]);
      }
    } finally { warned.mockRestore(); }
  });

  it("renews the same ticket while the page is in view, and stops once it is spent", async () => {
    const at = await keep([gives(TICKET), gives(TICKET), () => { throw new TypeError("down"); }, gives(TICKET), gives(OTHER), gives(OTHER)]);
    await at.renew!();
    expect(at.asked).toHaveLength(1);
    at.later(RENEW_MS); at.hide(); await at.renew!();
    expect(at.asked).toHaveLength(1);
    at.show(); await at.renew!();
    expect(at.asked[1]).toEqual(["/api/relay/home", { renew: TICKET }]);
    // a renewal that did not arrive is tried again at once
    at.later(RENEW_MS); await at.renew!(); await at.renew!();
    expect(at.asked).toHaveLength(4);
    at.later(RENEW_MS); await at.renew!();
    at.later(RENEW_MS); await at.renew!();
    expect(at.asked).toHaveLength(5);
    expect(at.linked()).toHaveLength(1);
  });
});
