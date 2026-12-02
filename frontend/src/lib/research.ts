export type Citation = { evidence_id: number; excerpt: string };
export type Fact = { label: string; value: string; citations: Citation[] };
export type Identity = { title: string; brand: string | null; variant: string | null; category: string | null; citations: Citation[] };
export type Offer = {
  title: string; store_name: string; url: string; purchase_url: string;
  price: number | null; currency: string | null; affiliate: boolean;
  affiliate_network: string | null; match_reason: string; checked_at: string;
  citations: Citation[]; price_citations: Citation[];
};
export type ResearchResult = {
  status: "identified" | "needs_clarification" | "not_found";
  product: Identity | null; clarification: string | null;
  facts: Fact[]; strengths: Fact[]; concerns: Fact[]; offers: Offer[];
  unknowns: string[]; warnings: string[];
  sources: { id: number; title: string; url: string }[];
  evidence: { id: number; text: string; source_ids: number[] }[];
  search_suggestions_html: string | null;
  checked_at: string; cached: boolean; processing_time_ms: number;
};

export function safeLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value: unknown): value is string => typeof value === "string";
const nullableText = (value: unknown) => value === null || text(value);
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const list = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check);
function citation(value: unknown) {
  return record(value) && number(value.evidence_id) && Number.isInteger(value.evidence_id) && text(value.excerpt);
}
function fact(value: unknown) {
  return record(value) && text(value.label) && text(value.value) && list(value.citations, citation);
}
export function validResult(value: unknown): value is ResearchResult {
  if (!record(value) || !["identified", "needs_clarification", "not_found"].includes(String(value.status))) return false;
  const product = value.product;
  if (product !== null && !(record(product) && text(product.title) && nullableText(product.brand)
    && nullableText(product.variant) && nullableText(product.category) && list(product.citations, citation))) return false;
  if (value.status === "identified" && product === null) return false;
  return nullableText(value.clarification) && list(value.facts, fact) && list(value.strengths, fact)
    && list(value.concerns, fact) && list(value.unknowns, text) && list(value.warnings, text)
    && list(value.sources, s => record(s) && number(s.id) && text(s.title) && text(s.url))
    && list(value.evidence, e => record(e) && number(e.id) && text(e.text) && list(e.source_ids, number))
    && list(value.offers, o => record(o) && text(o.title) && text(o.store_name) && text(o.url)
      && text(o.purchase_url) && (o.price === null || (number(o.price) && o.price > 0))
      && nullableText(o.currency) && typeof o.affiliate === "boolean" && nullableText(o.affiliate_network)
      && text(o.match_reason) && text(o.checked_at) && list(o.citations, citation) && list(o.price_citations, citation))
    && nullableText(value.search_suggestions_html) && text(value.checked_at) && Number.isFinite(Date.parse(value.checked_at))
    && typeof value.cached === "boolean" && number(value.processing_time_ms);
}

export async function researchProduct(query: string, signal: AbortSignal): Promise<ResearchResult> {
  const base = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1";
  const response = await fetch(`${base.endsWith("/") ? base.slice(0, -1) : base}/compare`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query_or_url: query }), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof data?.detail === "string" ? data.detail : "Research could not finish. Check your input and try again.");
  }
  if (!validResult(data)) {
    throw new Error("The server returned an incompatible response. Please update the backend and retry.");
  }
  return data;
}
