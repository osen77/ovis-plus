import { createHash, randomBytes } from "node:crypto";
import { inferDeviceKind, type DeviceKind } from "../../../../packages/protocol/access.ts";
import { DeviceGoneError, DeviceReadOnlyError, PcInAccountError } from "./device-pairing.ts";
import type { DeviceStoreCore } from "./device-store-core.ts";
import type { DeviceMatch, DeviceStoreState } from "./devices.ts";

/** How long a ticket stands past its last renewal: the page renews it while it is in use, so this is the time to open the icon. */
export const HOME_TICKET_MS = 60 * 60_000;
/** Pages of one device that may each hold a ticket (every load of the page takes its own); the oldest goes first. */
export const HOME_TICKETS_PER_DEVICE = 8;
/** A ticket is 32 random bytes in base64url: no six digits are ever taken for one, nor one for six digits. */
export const HOME_TICKET = /^[A-Za-z0-9_-]{43}$/;

interface Ticket { readonly by: string; readonly key: string | undefined; expires: number; deadline: number }

/**
 * [local patch: home-screen-pairing] The tickets an iPhone's Home Screen icon pairs with. iOS gives an icon a storage of
 * its own, so the pairing Safari made is not there; the paired page asks for a ticket, the icon carries it in its start
 * address, and its first open pairs a key of its own with it.
 *
 * A ticket admits one device, once, and never more than the device that asked for it: it stands only while that device
 * is still paired here with the same key and may drive. It is kept in memory and as a hash, apart from the six-digit code,
 * which it neither spends nor replaces. 256 random bits need no guess limit, so a wrong one counts against nobody.
 */
export class DeviceHome {
  private readonly tickets = new Map<string, Ticket>();

  constructor(private readonly state: Pick<DeviceStoreState, "clock">, private readonly core: DeviceStoreCore) {}

  /** A ticket for the paired device `by`: `renew` with a fresh hour when it is that device's and still stands, else a new one. */
  issue(by: string, renew: string | null = null, now = Date.now()): { ticket: string; expires_at: string } {
    this.core.assertWritable();
    if (!this.core.has(by)) throw new DeviceGoneError();
    if (!this.core.admission.canHoldCode(by)) throw new DeviceReadOnlyError();
    if (this.core.account() !== null) throw new PcInAccountError();
    this.prune(now);
    const until = { expires: now + HOME_TICKET_MS, deadline: this.state.clock.now() + HOME_TICKET_MS };
    const standing = renew === null ? undefined : this.tickets.get(digest(renew));
    if (renew !== null && standing?.by === by) {
      Object.assign(standing, until);
      return { ticket: renew, expires_at: new Date(until.expires).toISOString() };
    }
    const own = [...this.tickets].filter(([, ticket]) => ticket.by === by);
    for (const [id] of own.slice(0, Math.max(0, own.length - HOME_TICKETS_PER_DEVICE + 1))) this.tickets.delete(id);
    const ticket = randomBytes(32).toString("base64url");
    this.tickets.set(digest(ticket), { by, key: this.core.relayKeyOf(by), ...until });
    return { ticket, expires_at: new Date(until.expires).toISOString() };
  }

  /** Pairs `publicKey`, a key new to this PC, with a ticket that stands, and spends it. Null for any other, with nothing changed. */
  pair(ticket: string, label: string, publicKey: string, now = Date.now(), admit?: () => boolean, kind?: DeviceKind): { device: DeviceMatch } | null {
    this.prune(now);
    const id = digest(ticket), standing = this.tickets.get(id);
    if (standing === undefined) return null;
    if (this.core.account() !== null || !this.core.admission.canHoldCode(standing.by) || this.core.relayKeyOf(standing.by) !== standing.key) {
      this.tickets.delete(id);
      return null;
    }
    if (this.core.hasKey(publicKey) || this.core.isTombstoned(publicKey) || !this.core.admission.admits(publicKey)) return null;
    // asked last, as for any pairing: a relay pass that takes no new device spends no ticket
    if (admit && !admit()) return null;
    this.tickets.delete(id);
    return this.core.enrollment.pairAdded(label, publicKey, now, standing.by, kind ?? inferDeviceKind(label));
  }

  /** On both clocks, as a pairing code (DevicePairing.codeOver): a wall clock set back gives a ticket no time back. */
  private prune(now: number): void {
    for (const [id, ticket] of this.tickets) if (now > ticket.expires || this.state.clock.now() > ticket.deadline) this.tickets.delete(id);
  }
}

const digest = (ticket: string): string => createHash("sha256").update(ticket).digest("hex");
