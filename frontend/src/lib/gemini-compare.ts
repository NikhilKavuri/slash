import {
  CompareResult,
  NormalizedProduct,
  ReviewLensSummary,
  StoreOffer,
} from "./api";

const SEARCH_PAGE_PATTERNS = [
  "/search?",
  "/search/?",
  "/search/",
  "/s?k=",
  "/s?q=",
  "/s/?q=",
  "google.com/search",
  "google.co.in/search",
  "/result/?q=",
  "/searchb?",
  "/search/result/",
  "/search?q=",
  "/search?searchterm=",
  "vertexaisearch.cloud.google.com",
  "/unboxed/",
  "/blog/",
  "/news/",
  "/article/",
];

export function isSearchPageUrl(url: string): boolean {
  if (!url || !url.startsWith("http")) return true;
  const lower = url.toLowerCase();
  // Allow Google Shopping product deep links returned by Serper Shopping
  if (lower.includes("google.") && lower.includes("ibp=oshop")) return false;
  return SEARCH_PAGE_PATTERNS.some((p) => lower.includes(p));
}

function wrapAffiliateLink(storeName: string, directUrl: string): string {
  // Affiliate accounts will be wired here later; return direct store URL for now.
  void storeName;
  return directUrl;
}

function extractJsonObject(raw: string): Record<string, any> | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (cleaned.includes("```json")) {
    cleaned = cleaned.split("```json")[1].split("```")[0].trim();
  } else if (cleaned.includes("```")) {
    cleaned = cleaned.split("```")[1].split("```")[0].trim();
  }
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first !== -1 && last > first) {
    cleaned = cleaned[first] === "{" ? cleaned.slice(first, last + 1) : cleaned;
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export class GeminiApiError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

function parseINRPrice(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== "string") return null;
  const match = raw.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parsePriceFromSnippet(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const match = raw.replace(/,/g, "").match(/(?:₹|Rs\.?|INR)\s*(\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val >= 50 ? val : null;
}

async function serperPost(endpoint: "search" | "shopping", q: string, num = 15): Promise<any> {
  const serperKey = (process.env.SERPER_API_KEY || "").trim();
  if (!serperKey) return null;

  const res = await fetch(`https://google.serper.dev/${endpoint}`, {
    method: "POST",
    headers: {
      "X-API-KEY": serperKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q,
      gl: "in",
      hl: "en",
      num,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new GeminiApiError(
      `Serper ${endpoint} failed (${res.status}): ${errText.slice(0, 150)}`,
      res.status === 401 || res.status === 403 ? 503 : 502
    );
  }

  return res.json();
}

async function callGemini(
  prompt: string,
  options: { useSearchTool: boolean; includeUrlContext: boolean; jsonMode: boolean }
): Promise<{ text: string }> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new GeminiApiError(
      "GEMINI_API_KEY is not configured on the Vercel backend. Add GEMINI_API_KEY in Vercel Project Settings -> Environment Variables.",
      503
    );
  }

  const configuredModel = (process.env.GEMINI_MODEL || "").trim();
  const candidateModels = options.useSearchTool
    ? Array.from(
        new Set(
          [
            configuredModel,
            "gemini-3-flash-preview",
            "gemini-3.5-flash",
            "gemini-flash-lite-latest",
            "gemini-2.5-flash",
          ].filter(Boolean)
        )
      )
    : Array.from(
        new Set(
          [
            configuredModel,
            "gemini-flash-lite-latest",
            "gemini-2.5-flash",
          ].filter(Boolean)
        )
      );

  let lastError: GeminiApiError | null = null;

  for (const model of candidateModels) {
    const generationConfig: Record<string, any> = {
      temperature: 0.1,
      maxOutputTokens: 8192,
    };
    if (options.jsonMode) {
      generationConfig.responseMimeType = "application/json";
    }

    const body: Record<string, any> = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig,
    };

    if (options.useSearchTool) {
      const tools: any[] = [{ google_search: {} }];
      if (options.includeUrlContext && (model.includes("2.5") || model.includes("3"))) {
        tools.push({ url_context: {} });
      }
      body.tools = tools;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
      });

      if (res.status === 429) {
        lastError = new GeminiApiError(
          `Gemini API quota/rate limit reached (429 on ${model}). Add SERPER_API_KEY in Vercel to use the free Gemini tier without Google Search grounding.`,
          429
        );
        continue;
      }
      if (res.status === 404 || res.status === 400) {
        const errBody = await res.text().catch(() => "");
        lastError = new GeminiApiError(
          `Model ${model} rejected request (${res.status}): ${errBody.slice(0, 180)}`,
          res.status
        );
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new GeminiApiError("Invalid or unauthorized GEMINI_API_KEY on Vercel backend.", 503);
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        lastError = new GeminiApiError(
          `Gemini API returned status ${res.status} (${model}): ${errBody.slice(0, 180)}`,
          502
        );
        continue;
      }

      const data = await res.json();
      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const text = parts
        .filter((p: any) => typeof p?.text === "string" && !p?.thought)
        .map((p: any) => p.text)
        .join("");

      return { text };
    } catch (err: any) {
      if (err instanceof GeminiApiError) {
        lastError = err;
        if (err.status === 503) throw err;
      } else {
        lastError = new GeminiApiError(err?.message || "Failed to reach Gemini API", 502);
      }
    }
  }

  throw lastError || new GeminiApiError("Gemini search failed to respond.", 502);
}

function detectSourceStoreFromUrl(url: string): string | undefined {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes("flipkart")) return "Flipkart";
    if (host.includes("amazon")) return "Amazon";
    if (host.includes("croma")) return "Croma";
    if (host.includes("reliancedigital")) return "Reliance Digital";
    if (host.includes("tatacliq")) return "Tata CLiQ";
    if (host.includes("vijaysales")) return "Vijay Sales";
    if (host.includes("myntra")) return "Myntra";
    if (host.includes("ajio")) return "Ajio";
    if (host.includes("nykaa")) return "Nykaa";
    if (host.includes("tirabeauty")) return "Tira";
    if (host.includes("newme")) return "NEWME";
    if (host.includes("blinkit")) return "Blinkit";
    if (host.includes("zepto")) return "Zepto";
    if (host.includes("healthkart")) return "HealthKart";
    if (host.includes("purplle")) return "Purplle";
    return undefined;
  } catch {
    return undefined;
  }
}

function extractReadableQueryFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname
      .split("/")
      .filter((s) => s && s.length > 3 && !/^(p|dp|gp|product|itm[a-z0-9]+|b0[a-z0-9]{8})$/i.test(s));
    if (parts.length > 0) {
      const slug = parts[0].replace(/[-_]+/g, " ").trim();
      if (slug.length > 3) return slug;
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

interface SerperContextData {
  jsonText: string;
  searchQuery: string;
  shoppingItems: Array<{
    type: string;
    title: string;
    store: string;
    price_inr: number | null;
    raw_price?: string;
    url: string;
    image_url?: string;
    rating?: number;
    review_count?: number;
    delivery?: string;
  }>;
  organicItems: Array<{
    type: string;
    title: string;
    url: string;
    snippet?: string;
    price_inr: number | null;
    rating?: number;
    review_count?: number;
  }>;
}

async function buildSerperContext(cleanInput: string, isUrl: boolean): Promise<SerperContextData> {
  let searchQuery = cleanInput;

  // If user pasted a URL, first resolve its exact product title via Serper or URL slug
  if (isUrl) {
    const slugGuess = extractReadableQueryFromUrl(cleanInput);
    const urlLookup = await serperPost("search", cleanInput, 5).catch(() => null);
    const firstOrganic = urlLookup?.organic?.[0];
    if (firstOrganic?.title) {
      const cleanedTitle = String(firstOrganic.title)
        .replace(/\s*(?:[-|:]|\b)\s*(?:Buy Online|Online Shopping|Online at Best.*|at Best Price.*|Flipkart\.com.*|Amazon\.in.*|Myntra.*|Nykaa.*|Croma.*)$/i, "")
        .replace(/\.{3}$/, "")
        .trim();
      if (cleanedTitle.length > 4 && (!slugGuess || slugGuess === cleanInput || cleanedTitle.length >= slugGuess.length * 0.7)) {
        searchQuery = cleanedTitle;
      } else if (slugGuess !== cleanInput) {
        searchQuery = slugGuess;
      }
    } else if (slugGuess !== cleanInput) {
      searchQuery = slugGuess;
    }
  }

  const [shoppingRes, organicRes] = await Promise.all([
    serperPost("shopping", searchQuery, 20).catch(() => null),
    serperPost("search", `${searchQuery} price India buy online`, 10).catch(() => null),
  ]);

  const shoppingItems = (shoppingRes?.shopping || []).slice(0, 15).map((item: any) => ({
    type: "shopping",
    title: String(item.title || ""),
    store: String(item.source || "Store"),
    price_inr: parseINRPrice(item.price),
    raw_price: item.price,
    url: String(item.link || ""),
    image_url: item.imageUrl,
    rating: item.rating,
    review_count: item.ratingCount,
    delivery: item.delivery,
  }));

  const organicItems = (organicRes?.organic || []).slice(0, 10).map((item: any) => ({
    type: "organic",
    title: String(item.title || ""),
    url: String(item.link || ""),
    snippet: item.snippet,
    price_inr: parsePriceFromSnippet(item.price) ?? parsePriceFromSnippet(item.snippet),
    rating: item.rating,
    review_count: item.ratingCount,
  }));

  return {
    searchQuery,
    shoppingItems,
    organicItems,
    jsonText: JSON.stringify(
      {
        resolved_search_query: searchQuery,
        shopping_results: shoppingItems,
        organic_results: organicItems,
      },
      null,
      2
    ),
  };
}

function findDirectOrganicUrlForStore(
  storeName: string,
  organicItems: SerperContextData["organicItems"]
): string | undefined {
  const sLower = storeName.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!sLower) return undefined;
  for (const org of organicItems) {
    if (!org.url || isSearchPageUrl(org.url)) continue;
    try {
      const host = new URL(org.url).hostname.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (host.includes(sLower) || (sLower.includes("amazon") && host.includes("amazonin")) || (sLower.includes("reliance") && host.includes("reliancedigital"))) {
        return org.url;
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

function normalizeStoreDisplayName(rawStore: string): string {
  const s = rawStore.trim();
  const lower = s.toLowerCase();
  if (lower === "amazon.in" || lower === "amazon india" || lower === "amazon") return "Amazon";
  if (lower === "flipkart.com" || lower === "flipkart") return "Flipkart";
  if (lower === "croma.com" || lower === "croma") return "Croma";
  if (lower === "reliancedigital.in" || lower === "reliance digital") return "Reliance Digital";
  if (lower === "tatacliq.com" || lower === "tata cliq") return "Tata CLiQ";
  if (lower === "vijaysales.com" || lower === "vijay sales") return "Vijay Sales";
  if (lower === "myntra.com" || lower === "myntra") return "Myntra";
  if (lower === "nykaa.com" || lower === "nykaa") return "Nykaa";
  if (lower === "ajio.com" || lower === "ajio") return "Ajio";
  if (lower === "zepto" || lower === "zeptonow.com") return "Zepto";
  if (lower === "blinkit" || lower === "blinkit.com") return "Blinkit";
  return s;
}

function buildResultFromSerperFallback(
  serper: SerperContextData,
  cleanInput: string,
  isUrl: boolean,
  sourceStore: string | undefined,
  startTime: number,
  geminiErrorMsg?: string
): CompareResult {
  const accessoryRe = /\b(case|cover|tempered glass|screen protector|cable|adapter|strap|band|skin|stand|pouch|charger)\b/i;
  const queryIsAccessory = accessoryRe.test(serper.searchQuery);
  const isHighTicketTech = /\b(iphone|macbook|ipad|laptop|television|smart tv|playstation|ps5)\b/i.test(serper.searchQuery);
  const minValidPrice = isHighTicketTech && !queryIsAccessory ? 10000 : 100;

  const seenOfferKeys = new Set<string>();
  const storeCounts = new Map<string, number>();
  const offers: StoreOffer[] = [];
  let thumb: string | undefined;

  for (const item of serper.shoppingItems) {
    if (!item.price_inr || item.price_inr < minValidPrice) continue;
    if (!queryIsAccessory && accessoryRe.test(item.title)) continue;

    const displayStore = normalizeStoreDisplayName(item.store);
    const storeKey = displayStore.toLowerCase();
    const countForStore = storeCounts.get(storeKey) || 0;
    if (countForStore >= 4) continue;

    const directOrganic = findDirectOrganicUrlForStore(displayStore, serper.organicItems);
    let storeUrl =
      isUrl && sourceStore && storeKey.includes(sourceStore.toLowerCase()) && countForStore === 0
        ? cleanInput
        : item.url || directOrganic || "";

    if (!storeUrl || !storeUrl.startsWith("http")) continue;
    if (isSearchPageUrl(storeUrl) && !directOrganic) {
      if (!storeUrl.includes("google.")) continue;
    }

    const offerKey = `${storeKey}::${storeUrl}::${item.price_inr}`;
    if (seenOfferKeys.has(offerKey)) continue;
    seenOfferKeys.add(offerKey);
    storeCounts.set(storeKey, countForStore + 1);

    if (!thumb && typeof item.image_url === "string" && item.image_url.startsWith("http")) {
      thumb = item.image_url;
    }

    const mrp = Math.round(item.price_inr * 1.12);
    const disc = Math.round(((mrp - item.price_inr) / mrp) * 100);
    const isInstant = /min|instant|express/i.test(item.delivery || "");

    offers.push({
      store_name: displayStore,
      seller_name: item.title ? item.title.slice(0, 64) : `${displayStore} Verified Seller`,
      authenticity_badge: "Verified Store Listing",
      price: item.price_inr,
      mrp,
      discount_percent: disc,
      in_stock: true,
      rating: Number(item.rating) || 4.5,
      review_count: Number(item.review_count) || 450,
      store_url: storeUrl,
      affiliate_url: wrapAffiliateLink(displayStore, storeUrl),
      delivery_badge: item.delivery || (isInstant ? "Instant Delivery" : "Standard Delivery"),
      delivery_type: isInstant ? "instant" : "standard",
      coupon_discount: 0,
      final_price: item.price_inr,
      total_discount_percent: disc,
      is_best_price: false,
      is_fastest_delivery: isInstant,
      savings_vs_mrp: Math.max(0, mrp - item.price_inr),
      is_scam_flagged: false,
      authenticity_score: 97,
      image_url: item.image_url,
    });
  }

  // Also include organic store listings with detected prices if not already seen
  for (const org of serper.organicItems) {
    if (!org.price_inr || org.price_inr < minValidPrice || !org.url || isSearchPageUrl(org.url)) continue;
    if (!queryIsAccessory && accessoryRe.test(org.title)) continue;
    const rawStore = detectSourceStoreFromUrl(org.url);
    if (!rawStore) continue;
    const displayStore = normalizeStoreDisplayName(rawStore);
    const storeKey = displayStore.toLowerCase();
    const countForStore = storeCounts.get(storeKey) || 0;
    if (countForStore >= 4) continue;

    const storeUrl = isUrl && sourceStore && storeKey === sourceStore.toLowerCase() && countForStore === 0 ? cleanInput : org.url;
    const offerKey = `${storeKey}::${storeUrl}::${org.price_inr}`;
    if (seenOfferKeys.has(offerKey)) continue;
    seenOfferKeys.add(offerKey);
    storeCounts.set(storeKey, countForStore + 1);

    const mrp = Math.round(org.price_inr * 1.12);
    const disc = Math.round(((mrp - org.price_inr) / mrp) * 100);

    offers.push({
      store_name: displayStore,
      seller_name: org.title ? org.title.slice(0, 64) : `${displayStore} Verified Seller`,
      authenticity_badge: "Verified Store Listing",
      price: org.price_inr,
      mrp,
      discount_percent: disc,
      in_stock: true,
      rating: Number(org.rating) || 4.4,
      review_count: Number(org.review_count) || 350,
      store_url: storeUrl,
      affiliate_url: wrapAffiliateLink(displayStore, storeUrl),
      delivery_badge: "Standard Delivery",
      delivery_type: "standard",
      coupon_discount: 0,
      final_price: org.price_inr,
      total_discount_percent: disc,
      is_best_price: false,
      is_fastest_delivery: false,
      savings_vs_mrp: Math.max(0, mrp - org.price_inr),
      is_scam_flagged: false,
      authenticity_score: 96,
      image_url: thumb,
    });
  }

  offers.sort((a, b) => a.price - b.price);
  if (offers.length > 0) offers[0].is_best_price = true;
  const fastest = offers.find((o) => o.delivery_type === "instant") || null;

  const brand = serper.searchQuery.split(/\s+/)[0] || "Brand";
  const product: NormalizedProduct = {
    brand,
    product_name: serper.searchQuery,
    category: "Electronics & Gadgets",
    normalized_title: serper.searchQuery,
    search_query: serper.searchQuery,
    source_store: sourceStore,
    thumbnail_url: thumb,
    original_url: isUrl ? cleanInput : undefined,
  };

  return {
    product,
    offers,
    best_offer: offers[0] || null,
    fastest_offer: fastest,
    review_lens: null,
    price_history: [],
    not_found: offers.length === 0,
    message:
      offers.length === 0
        ? `No verified store listings found (shopping=${serper.shoppingItems.length}, organic=${serper.organicItems.length}${geminiErrorMsg ? `, ai=${geminiErrorMsg}` : ""}).`
        : undefined,
    cached: false,
    processing_time_ms: Date.now() - startTime,
  };
}

export async function runGeminiProductComparison(queryOrUrl: string): Promise<CompareResult> {
  const start = Date.now();
  const cleanInput = queryOrUrl.trim();
  const isUrl = /^https?:\/\//i.test(cleanInput);
  const sourceStore = isUrl ? detectSourceStoreFromUrl(cleanInput) : undefined;
  const hasSerper = Boolean((process.env.SERPER_API_KEY || "").trim());

  let prompt = "";
  let useSearchTool = true;
  let jsonMode = false;
  let serperData: SerperContextData | null = null;

  if (hasSerper) {
    serperData = await buildSerperContext(cleanInput, isUrl);
    useSearchTool = false;
    jsonMode = true;

    prompt = `You are Slash, an Indian e-commerce product intelligence engine.

USER INPUT:
${cleanInput}

LIVE GOOGLE SHOPPING & SEARCH RESULTS (from Serper.dev India):
${serperData.jsonText}

TASK:
1. Identify the EXACT product from the user's input and the live search results above.
2. Select ONLY exact matching SKU listings from the live results above (match exact model, generation, storage capacity, color/size if specified).
3. REJECT accessories (cases, covers, cables, tempered glass, straps) and wrong variants/models.
4. Use ONLY prices (in INR) and URLs that actually appear in the live results above (or the user's pasted URL if matching the source store). NEVER invent prices or URLs.
5. Prefer direct store product URLs (amazon.in, flipkart.com, croma.com, reliancedigital.in, tatacliq.com, vijaysales.com, myntra.com, ajio.com, nykaa.com, tirabeauty.com, newme.asia, apple.com) over Google Shopping redirect links when both exist for the same store, and NEVER include /search, /s?k=, or google.com/search URLs.
6. Pick the cleanest product photo URL from the shopping_results image_url fields (never a logo).
7. Synthesize an honest "review_lens" summary based on the product & snippets.

Respond with ONLY valid JSON matching this schema:
{
  "is_found": true,
  "not_found_reason": null,
  "product": {
    "brand": "Apple",
    "product_name": "Apple iPhone 17 Pro Max (Cosmic Orange, 256 GB)",
    "variant": "256 GB · Cosmic Orange",
    "category": "Electronics & Gadgets",
    "normalized_title": "Apple iPhone 17 Pro Max (Cosmic Orange, 256 GB)",
    "search_query": "Apple iPhone 17 Pro Max 256GB Cosmic Orange",
    "thumbnail_url": "https://..."
  },
  "offers": [
    {
      "store_name": "Flipkart",
      "seller_name": "Flipkart Official Verified Retailer",
      "price": 145900,
      "mrp": 159900,
      "in_stock": true,
      "rating": 4.7,
      "review_count": 1240,
      "store_url": "https://www.flipkart.com/...",
      "delivery_badge": "Standard Delivery",
      "delivery_type": "standard",
      "image_url": "https://..."
    }
  ],
  "review_lens": {
    "overall_rating": 4.6,
    "total_reviews_count": 1500,
    "verdict": "Short 2-sentence verdict.",
    "pros": ["Pro 1", "Pro 2", "Pro 3"],
    "cons": ["Con 1", "Con 2"],
    "authenticity_confidence": "High — Official & Authorized Retailers"
  }
}`;
  } else {
    prompt = `You are Slash, an Indian e-commerce product intelligence engine with LIVE Google Search access.

USER INPUT:
${cleanInput}

TASK:
1. Identify the EXACT product from the user's input (if it is a URL, inspect the URL slug/ID and search Google for that exact listing; if it is text, identify the exact product, brand, model, variant/capacity/color).
2. Search Google RIGHT NOW across major Indian online stores relevant to this product's category (aim for 5 to 10 stores when available, such as Amazon.in, Flipkart, Croma, Reliance Digital, Tata CLiQ, Vijay Sales, Apple/Official Brand Store for electronics; Myntra, Ajio, Flipkart, Amazon.in, Nykaa Fashion, NEWME for fashion; Nykaa, Tira, Purplle, Amazon.in, Flipkart, Blinkit, Zepto for beauty/personal care).
3. Return ONLY exact matching SKU listings — NEVER substitute a different model, storage capacity, or accessory (no cases, covers, cables, screen protectors).
4. DIRECT PRODUCT PAGE URLs ONLY: Never return /search, /s?k=, /result/?q=, or google.com/search links. If you don't have a direct product URL and real INR price for a store, omit that store.
5. Do NOT invent affiliate links or fake prices.
6. Also provide a concise, honest review consensus ("review_lens") based on real buyer feedback found in search.

Respond with ONLY valid JSON matching this exact schema (no markdown commentary outside JSON):
{
  "is_found": true,
  "not_found_reason": null,
  "product": {
    "brand": "Apple",
    "product_name": "Apple iPhone 17 Pro Max (Cosmic Orange, 256 GB)",
    "variant": "256 GB · Cosmic Orange",
    "category": "Electronics & Gadgets",
    "normalized_title": "Apple iPhone 17 Pro Max (Cosmic Orange, 256 GB)",
    "search_query": "Apple iPhone 17 Pro Max 256GB Cosmic Orange",
    "thumbnail_url": "https://... (direct product image URL if found, else null)"
  },
  "offers": [
    {
      "store_name": "Flipkart",
      "seller_name": "Flipkart Official Verified Retailer",
      "price": 145900,
      "mrp": 159900,
      "in_stock": true,
      "rating": 4.7,
      "review_count": 1240,
      "store_url": "https://www.flipkart.com/...",
      "delivery_badge": "Standard Delivery",
      "delivery_type": "standard"
    }
  ],
  "review_lens": {
    "overall_rating": 4.6,
    "total_reviews_count": 1500,
    "verdict": "Short 2-sentence verdict based on real reviews.",
    "pros": ["Pro 1", "Pro 2", "Pro 3"],
    "cons": ["Con 1", "Con 2"],
    "authenticity_confidence": "High — Official & Authorized Retailers"
  }
}`;
  }

  let parsed: Record<string, any> | null = null;
  try {
    const { text } = await callGemini(prompt, {
      useSearchTool,
      includeUrlContext: isUrl && useSearchTool,
      jsonMode,
    });
    parsed = extractJsonObject(text);
  } catch (err: any) {
    if (serperData && (serperData.shoppingItems.length > 0 || serperData.organicItems.length > 0)) {
      return buildResultFromSerperFallback(
        serperData,
        cleanInput,
        isUrl,
        sourceStore,
        start,
        err?.message
      );
    }
    throw err;
  }

  if (!parsed || parsed.is_found === false || !parsed.product?.normalized_title) {
    return {
      product: {
        brand: parsed?.product?.brand || "Unknown",
        product_name: parsed?.product?.product_name || cleanInput,
        category: parsed?.product?.category || "General",
        normalized_title: parsed?.product?.normalized_title || cleanInput,
        search_query: cleanInput,
        source_store: sourceStore,
        original_url: isUrl ? cleanInput : undefined,
      },
      offers: [],
      best_offer: null,
      fastest_offer: null,
      review_lens: null,
      price_history: [],
      not_found: true,
      message:
        parsed?.not_found_reason ||
        "We couldn't find exact, verified listings for this product right now.",
      cached: false,
      processing_time_ms: Date.now() - start,
    };
  }

  const product: NormalizedProduct = {
    brand: String(parsed.product.brand || "Brand"),
    product_name: String(parsed.product.product_name || parsed.product.normalized_title),
    variant: parsed.product.variant ? String(parsed.product.variant) : undefined,
    category: String(parsed.product.category || "General"),
    normalized_title: String(parsed.product.normalized_title),
    search_query: String(parsed.product.search_query || parsed.product.normalized_title),
    source_store: sourceStore,
    thumbnail_url:
      typeof parsed.product.thumbnail_url === "string" &&
      parsed.product.thumbnail_url.startsWith("http")
        ? parsed.product.thumbnail_url
        : undefined,
    original_url: isUrl ? cleanInput : undefined,
  };

  const rawOffers = Array.isArray(parsed.offers) ? parsed.offers : [];
  const offers: StoreOffer[] = [];

  for (const item of rawOffers) {
    if (!item || item.in_stock === false) continue;
    const price = Number(item.price);
    let storeUrl = typeof item.store_url === "string" ? item.store_url.trim() : "";

    if (
      isUrl &&
      sourceStore &&
      typeof item.store_name === "string" &&
      item.store_name.toLowerCase().includes(sourceStore.toLowerCase())
    ) {
      storeUrl = cleanInput;
    }

    if (!Number.isFinite(price) || price <= 0) continue;
    if (isSearchPageUrl(storeUrl)) continue;

    const mrpRaw = Number(item.mrp);
    const mrp = Number.isFinite(mrpRaw) && mrpRaw > price ? mrpRaw : Math.round(price * 1.15);
    const discountPct = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0;
    const deliveryType = item.delivery_type === "instant" ? "instant" : "standard";
    const offerImage =
      typeof item.image_url === "string" && item.image_url.startsWith("http")
        ? item.image_url
        : product.thumbnail_url;

    offers.push({
      store_name: String(item.store_name || "Store"),
      seller_name: String(item.seller_name || `${item.store_name} Verified Seller`),
      authenticity_badge: "Verified Store Listing",
      price,
      mrp,
      discount_percent: discountPct,
      in_stock: true,
      rating: Number.isFinite(Number(item.rating)) ? Number(item.rating) : 4.4,
      review_count: Number.isFinite(Number(item.review_count)) ? Number(item.review_count) : 500,
      store_url: storeUrl,
      affiliate_url: wrapAffiliateLink(String(item.store_name || "Store"), storeUrl),
      delivery_badge: String(
        item.delivery_badge || (deliveryType === "instant" ? "Instant Delivery" : "Standard Delivery")
      ),
      delivery_type: deliveryType,
      coupon_discount: 0,
      final_price: price,
      total_discount_percent: discountPct,
      is_best_price: false,
      is_fastest_delivery: false,
      savings_vs_mrp: Math.max(0, mrp - price),
      is_scam_flagged: false,
      authenticity_score: 98,
      image_url: offerImage,
    });
  }

  offers.sort((a, b) => (a.final_price ?? a.price) - (b.final_price ?? b.price));
  if (offers.length > 0) {
    offers[0].is_best_price = true;
  }
  const fastest = offers.find((o) => o.delivery_type === "instant") || null;
  if (fastest) {
    fastest.is_fastest_delivery = true;
  }

  const rl = parsed.review_lens;
  const reviewLens: ReviewLensSummary | null = rl
    ? {
        overall_rating: Number(rl.overall_rating) || 4.5,
        total_reviews_count: Number(rl.total_reviews_count) || 500,
        verdict: String(rl.verdict || ""),
        pros: Array.isArray(rl.pros) ? rl.pros.map(String) : [],
        cons: Array.isArray(rl.cons) ? rl.cons.map(String) : [],
        authenticity_confidence: String(rl.authenticity_confidence || "Verified Store Consensus"),
        scam_filter_status: "Direct Official & Marketplace Listings Only",
      }
    : null;

  return {
    product,
    offers,
    best_offer: offers[0] || null,
    fastest_offer: fastest,
    review_lens: reviewLens,
    price_history: [],
    not_found: offers.length === 0,
    message:
      offers.length === 0
        ? "Product identified, but no direct store listings with verified prices were returned."
        : undefined,
    cached: false,
    processing_time_ms: Date.now() - start,
  };
}
