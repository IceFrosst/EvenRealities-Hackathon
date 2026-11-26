import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';

/**
 * Protobuf3 omits zero-value fields, so a G2 tap (CLICK_EVENT = 0) arrives as an envelope
 * with no `eventType` at all. The default is resolved INSIDE each envelope: an event that
 * carries no sys/text/list envelope (audio, etc.) is never a click.
 */
function envelopeType(envelope: { eventType?: unknown } | null | undefined): OsEventTypeList | null {
  if (!envelope) {
    return null;
  }
  const raw = envelope.eventType;
  if (raw === undefined || raw === null || raw === 0) {
    return OsEventTypeList.CLICK_EVENT;
  }
  const normalized = OsEventTypeList.fromJson(raw);
  return normalized ?? null;
}

/**
 * The effective glasses event type of an EvenHub event, or null when it has no
 * sys/text/list envelope. An explicit non-click id on any envelope wins; otherwise a
 * present envelope without a type (or with 0) is CLICK_EVENT.
 */
export function resolveGlassesEventType(event: EvenHubEvent): OsEventTypeList | null {
  const types = [event.sysEvent, event.textEvent, event.listEvent]
    .map((e) => envelopeType(e as { eventType?: unknown } | undefined))
    .filter((t): t is OsEventTypeList => t !== null);
  if (types.length === 0) {
    return null;
  }
  return types.find((t) => t !== OsEventTypeList.CLICK_EVENT) ?? OsEventTypeList.CLICK_EVENT;
}

export function isGlassesClick(event: EvenHubEvent): boolean {
  return resolveGlassesEventType(event) === OsEventTypeList.CLICK_EVENT;
}
