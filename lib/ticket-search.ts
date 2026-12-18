import { parseTicketContent } from "@/lib/ticket-content";

function normalizeSearchText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

/** Numero ticket cercato come `1448` o `#1448`. */
export function parseTicketNumberQuery(query: string): number | null {
  const match = query.trim().match(/^#?(\d+)$/);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

export function ticketMatchesTicketNumberQuery(
  ticket: { ticket_number?: number | string | null },
  query: string
): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const queryNumber = parseTicketNumberQuery(trimmed);
  if (queryNumber == null) return false;
  const numeric = Number(ticket.ticket_number);
  return Number.isFinite(numeric) && numeric === queryNumber;
}

export function ticketMatchesOrderQuery(
  ticket: {
    title?: string | null;
    description?: string | null;
    order_reference?: string | null;
  },
  query: string
): boolean {
  const normalizedQuery = normalizeSearchText(query).replace(/^#/, "");
  if (!normalizedQuery) return true;
  const parsed = parseTicketContent(ticket);
  const refs = [ticket.order_reference, parsed.orderReference]
    .map((value) => normalizeSearchText(value).replace(/^#/, ""))
    .filter(Boolean);
  return refs.some((ref) => ref === normalizedQuery);
}

/** Campi testuali usati dalla ricerca libera in dashboard. */
export function getTicketSearchHaystack(ticket: {
  title?: string | null;
  description?: string | null;
  order_reference?: string | null;
  shipping_info?: string | null;
  delivery_info?: string | null;
  documents_note?: string | null;
  case_type?: string | null;
}): string {
  const parsed = parseTicketContent(ticket);

  return [
    ticket.title,
    parsed.cleanTitle,
    parsed.summary,
    parsed.preview,
    parsed.rawBody,
    parsed.from,
    parsed.orderReference,
    ticket.order_reference,
    ticket.shipping_info,
    ticket.delivery_info,
    ticket.documents_note,
    ticket.case_type,
  ]
    .map(normalizeSearchText)
    .filter(Boolean)
    .join(" ");
}

export function ticketMatchesSearchQuery(
  ticket: Parameters<typeof getTicketSearchHaystack>[0],
  query: string
): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  const haystack = getTicketSearchHaystack(ticket);
  return haystack.includes(normalizedQuery);
}
