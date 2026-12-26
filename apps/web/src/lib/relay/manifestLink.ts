import { inNativeApp, onIos } from "../nativeApp.ts";
import { serverIdOfPath } from "../shellMode.ts";

/**
 * [local patch: home-screen-pairing] When the hosted shell links its manifest (homeScreen.ts says why it is only named in
 * index.html). Apart from homeScreen.ts, which needs the relay's code: the page's first script loads this one.
 */
type Page = Pick<Document, "querySelector" | "createElement" | "head">;

/** Links the page's manifest: its own, or `href` in its place. Once: a page that links one already keeps it. */
export function linkManifest(page: Page | undefined = globalThis.document, href?: string): void {
  if (page === undefined) return;
  const named = page.querySelector('link[rel="ovis-manifest"]');
  if (named === null || page.querySelector('link[rel="manifest"]') !== null) return;
  const link = page.createElement("link");
  link.rel = "manifest";
  if (href === undefined) link.crossOrigin = "use-credentials";
  link.href = href ?? named.getAttribute("href") ?? "manifest.webmanifest";
  page.head.append(link);
}

/** Whether the manifest waits for an icon's ticket: a PC's own page in an iPhone or iPad browser tab. */
export function manifestWaits(pathname: string, env: { userAgent: string; maxTouchPoints: number; standalone?: boolean }): boolean {
  return serverIdOfPath(pathname) !== null && onIos(env) && env.standalone !== true && !inNativeApp();
}
