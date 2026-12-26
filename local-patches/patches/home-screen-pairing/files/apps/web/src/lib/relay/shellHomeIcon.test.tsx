/** [local patch: home-screen-pairing] A Home Screen icon's opens: the first by its ticket, and what follows. */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { isValidElement, type ReactNode } from "react";
import { exportPublicKey, generateKeyPair } from "../../../../../packages/mux/relay-e2ee.ts";
import { MuxProtocolError } from "../../../../../packages/mux/relay-mux.ts";
import type { RelayOffer } from "../../../../../packages/mux/relay-offer.ts";
import { deriveServerId } from "../../../../../packages/crypto/relay-server-proof.ts";
import { RelayShell, type RelayShellProps } from "../../components/RelayShell.tsx";
import { nativeTransport, setTransport } from "../transport.ts";
import type { RelayDevice, ShellDeviceStore } from "./device.ts";
import { labelDevice, thisDeviceLabel } from "../phone.ts";
import { homeAddress } from "./homeScreen.ts";
import { mountRelayShell } from "./shell.tsx";
import { createShellTestPage } from "./shell.fixture.ts";

const APP = "https://phone.example:18443", TICKET = "t".repeat(43);

describe("a Home Screen icon's page", () => {
  let browser: ReturnType<typeof createShellTestPage>;
  beforeEach(() => { browser = createShellTestPage(); browser.setVisibility("hidden"); });
  afterEach(() => { setTransport(nativeTransport); browser.dispose(); });

  const open = async (options: { standalone: boolean; saved?: boolean; error?: Error }) => {
    Object.assign(navigator, { standalone: options.standalone, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)" });
    const { publicKey } = generateKeyPair(), server_public_key = exportPublicKey(publicKey), server_id = deriveServerId(publicKey);
    const offer: RelayOffer = { v: 1, server_id, server_public_key, relay: "wss://relay.example", name: "Desk" };
    const saved: RelayDevice | undefined = options.saved ? { server_id, device_id: "0".repeat(16), private_key: {} as CryptoKey, public_spki: "spki", label: "Phone", server_public_key, relay: offer.relay, name: "Desk" } : undefined;
    const store: ShellDeviceStore = { get: async () => saved, list: async () => saved ? [saved] : [], remove: async () => {}, removeRow: async () => false, update: async () => { throw new TypeError("not admitted"); } };
    const drawn: RelayShellProps[] = [], asked: (string | undefined)[] = [];
    const render = (node: ReactNode): void => {
      if (!isValidElement<{ readonly children?: ReactNode }>(node)) return;
      if (node.type === RelayShell && isValidElement<RelayShellProps>(node)) { drawn.push(node.props); return; }
      render(node.props.children);
    };
    await mountRelayShell({
      container: Object.create(null), entryUrl: homeAddress(offer, TICKET, APP), shellVersion: "1.0.0", store, label: "Phone", accountStore: browser.accountStore, accountService: null,
      createRoot: () => ({ render, unmount() {} }), renderApp: () => { throw new TypeError("not admitted"); }, navigate: () => {},
      open: async (to) => { asked.push(to.code); throw options.error ?? new MuxProtocolError("auth_failed", "no"); },
    });
    return { asked, last: drawn.at(-1)!, kinds: drawn.map((props) => props.state.kind) };
  };

  it("pairs with its ticket at once, with nothing to confirm; a ticket that is over leaves the page that asks for a scan", async () => {
    const at = await open({ standalone: true });
    expect(at.asked).toEqual([TICKET]);
    expect(at.kinds).not.toContain("confirm");
    expect(at.last.state.kind).toBe("empty");
  });

  it("keeps the ticket for Try again when the PC did not answer", async () => {
    const at = await open({ standalone: true, error: new MuxProtocolError("timeout", "no answer") });
    expect(at.last.state).toMatchObject({ kind: "failed", failure: "pc-offline" });
    at.last.onRetry();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(at.asked).toEqual([TICKET, TICKET]);
  });

  it("opens by its own pairing from then on, and its address pairs nothing in a browser tab", async () => {
    expect((await open({ standalone: true, saved: true })).asked).toEqual([undefined]);
    const tab = await open({ standalone: false });
    expect(tab.asked).toEqual([]);
    expect(tab.last.state.kind).toBe("empty");
  });

  it("is named apart from the same phone's Safari in the PC's device list", () => {
    const names = [true, false].map((standalone) => {
      Object.assign(navigator, { standalone, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Mobile/15E148 Safari/604.1" });
      return thisDeviceLabel();
    });
    expect(names).toEqual(["Ovis app (iPhone)", "Safari (iPhone)"]);
    expect(names.map(labelDevice)).toEqual(["iPhone", "iPhone"]);
  });
});
