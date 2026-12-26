/** [local patch: home-screen-pairing] What a Home Screen icon's ticket admits, how often, for how long, and what ends it. */
import { describe, expect, it } from "bun:test";
import { deviceStoreRows } from "../../account/device-store-rows.ts";
import { PcAccountState } from "../../account/pc-binding.ts";
import { TestClock } from "../../../../packages/protocol/time.test-helpers.ts";
import { HOME_TICKET, HOME_TICKET_MS, HOME_TICKETS_PER_DEVICE } from "./device-home.ts";
import { DeviceGoneError, DeviceReadOnlyError, DeviceStore } from "./devices.ts";
import { publicKey, registryFile, useDeviceFiles } from "./device-store.fixture.ts";

const { folder } = useDeviceFiles("ovis-device-home-");
const NOW = Date.parse("2026-12-26T00:00:00Z");
/** An hour written out here, not read from the code under test. */
const HOUR = 3_600_000;

/** `flagged`: with the account release flag on, as the desktop app runs. */
async function paired(flagged: boolean) {
  const dir = folder(), clock = new TestClock();
  const pc = flagged ? PcAccountState.open(dir) : null;
  const store = pc === null ? new DeviceStore(dir)
    : new DeviceStore(dir, null, null, { pc, joinedRows: devices => deviceStoreRows({ stateDir: dir, pc, serverId: () => null }, devices, () => false) });
  store.useClock(clock);
  const phone = store.pairRelay(store.startPairing(NOW).code, "Safari (iPhone)", await publicKey(), NOW)!.device;
  return { dir, clock, store, phone, ids: () => store.list(null).map((device) => device.id) };
}

describe.each([false, true])("a Home Screen icon's ticket (account flag: %p)", (flagged) => {
  it("pairs one new device, once, as the addition of the device that asked", async () => {
    const { dir, store, phone, ids } = await paired(flagged);
    const { ticket, expires_at } = store.homeTicket(phone.id, null, NOW);
    expect(ticket).toMatch(HOME_TICKET);
    expect(Date.parse(expires_at)).toBe(NOW + HOUR);
    expect(HOME_TICKET_MS).toBe(HOUR);

    const key = await publicKey();
    const icon = store.pairRelay(ticket, "Safari (iPhone)", key, NOW + 1)?.device;
    expect(icon).toMatchObject({ role: "drive" });
    expect(ids()).toEqual([phone.id, icon!.id]);
    expect(registryFile(dir).devices[1]).toMatchObject({ relay_public_key: key, added_by: phone.id });

    expect(store.pairRelay(ticket, "Safari (iPhone)", await publicKey(), NOW + 2)).toBeNull();
    expect(ids()).toHaveLength(2);
  });

  it("ends an hour after its last renewal, on either clock", async () => {
    const { store, clock, phone } = await paired(flagged);
    const first = store.homeTicket(phone.id, null, NOW).ticket;
    clock.advance(HOUR - 1);
    expect(store.homeTicket(phone.id, first, NOW + HOUR - 1).ticket).toBe(first);
    clock.advance(HOUR - 1);
    const late = store.homeTicket(phone.id, null, NOW + 2 * HOUR - 2).ticket;
    clock.advance(2);
    // the renewed one is past its hour on the store's clock, though the wall clock was set back
    expect(store.pairRelay(first, "Icon", await publicKey(), NOW)).toBeNull();
    expect(store.pairRelay(late, "Icon", await publicKey(), NOW + 4 * HOUR)).toBeNull();
  });

  it("is never renewed once it is spent, over, or another device's: the answer is a new one", async () => {
    const { store, phone } = await paired(flagged);
    const other = store.pairRelay(store.startPairing(NOW).code, "Other", await publicKey(), NOW)!.device;
    const spent = store.homeTicket(phone.id, null, NOW).ticket;
    expect(store.pairRelay(spent, "Icon", await publicKey(), NOW)).not.toBeNull();
    expect(store.homeTicket(phone.id, spent, NOW).ticket).not.toBe(spent);
    const mine = store.homeTicket(phone.id, null, NOW).ticket;
    expect(store.homeTicket(other.id, mine, NOW).ticket).not.toBe(mine);
    expect(store.pairRelay(spent, "Icon", await publicKey(), NOW)).toBeNull();
  });

  it("goes with the device that asked: removed, or made one that only watches", async () => {
    const { store, phone, ids } = await paired(flagged);
    const keeper = store.pairRelay(store.startPairing(NOW).code, "Keeper", await publicKey(), NOW)!.device;
    const watched = store.homeTicket(phone.id, null, NOW).ticket;
    store.update(phone.id, { role: "watch" });
    expect(store.pairRelay(watched, "Icon", await publicKey(), NOW)).toBeNull();
    expect(() => store.homeTicket(phone.id, null, NOW)).toThrow(DeviceReadOnlyError);
    store.update(phone.id, { role: "drive" });
    // judged as it is used: it does not come back with the right
    expect(store.pairRelay(watched, "Icon", await publicKey(), NOW)).toBeNull();

    const revoked = store.homeTicket(phone.id, null, NOW).ticket;
    store.revoke(phone.id);
    expect(store.pairRelay(revoked, "Icon", await publicKey(), NOW)).toBeNull();
    expect(() => store.homeTicket(phone.id, null, NOW)).toThrow(DeviceGoneError);
    const last = store.homeTicket(keeper.id, null, NOW).ticket;
    store.revokeAll();
    expect(store.pairRelay(last, "Icon", await publicKey(), NOW)).toBeNull();
    expect(ids()).toEqual([]);
  });

  it("leaves the code on the PC's screen, its guesses and the failure limit alone", async () => {
    const { store, phone } = await paired(flagged);
    const code = store.startPairing(NOW).code;
    const { ticket } = store.homeTicket(phone.id, null, NOW);
    for (let i = 0; i < 30; i++) expect(store.pairRelay("A".repeat(43), "Stranger", await publicKey(), NOW)).toBeNull();
    expect(store.pairRelay(ticket, "Icon", await publicKey(), NOW)).not.toBeNull();
    expect(store.activePairing(NOW)?.code).toBe(code);
    expect(store.pairRelay(code, "Second phone", await publicKey(), NOW)).not.toBeNull();
  });

  it("takes no key this PC knows or removed, and spends nothing on one or on a refused relay pass", async () => {
    const { store, phone } = await paired(flagged);
    const removed = await publicKey(), known = await publicKey();
    store.revoke(store.pairRelay(store.startPairing(NOW).code, "Old", removed, NOW)!.device.id);
    store.pairRelay(store.startPairing(NOW).code, "Known", known, NOW);
    const { ticket } = store.homeTicket(phone.id, null, NOW);
    expect(store.pairRelay(ticket, "Icon", removed, NOW)).toBeNull();
    expect(store.pairRelay(ticket, "Icon", known, NOW)).toBeNull();
    expect(store.pairRelay(ticket, "Icon", "not a key", NOW)).toBeNull();
    expect(store.pairRelay(ticket, "Icon", await publicKey(), NOW, () => false)).toBeNull();
    expect(store.pairRelay(ticket, "Icon", await publicKey(), NOW, () => true)).not.toBeNull();
  });

  it("keeps the latest tickets of a device's pages", async () => {
    const { store, phone } = await paired(flagged);
    const tickets = Array.from({ length: HOME_TICKETS_PER_DEVICE + 1 }, () => store.homeTicket(phone.id, null, NOW).ticket);
    expect(store.pairRelay(tickets[0]!, "Icon", await publicKey(), NOW)).toBeNull();
    expect(store.pairRelay(tickets[1]!, "Icon", await publicKey(), NOW)).not.toBeNull();
  });
});
