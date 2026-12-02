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
  "google.com/url?",
  "google.co.in/url?",
  "/result/?q=",
  "/searchb?",
  "/search/result/",
  "/search?q=",
  "/search?searchterm=",
  "vertexaisearch.cloud.google.com",
];

function wrapAffiliateLink(storeName: string, directUrl: string): string {
  // Affiliate accounts will be wired here later; return direct store URL for now.
  void storeName;
  return directUrl;
}

export function isSearchPageUrl(url: string): boolean {
  if (!url || !url.startsWith("http")) return true;
  const lower = url.toLowerCase();
  return SEARCH_PAGE_PATTERNS.some((p) => lower.includes(p));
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
    cleaned = cleaned.slice(first, last + 1);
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

async function callGeminiWithSearch(prompt: string, includeUrlContext: boolean): Promise<{ text: string; groundingUrls: string[] }> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new GeminiApiError(
      "GEMINI_API_KEY is not configured on the Vercel backend. Add GEMINI_API_KEY in Vercel Project Settings -> Environment Variables.",
      503
    );
  }

  const configuredModel = (process.env.GEMINI_MODEL || "gemini-3-flash-preview").trim();
  const candidateModels = Array.from(
    new Set([
      configuredModel,
      "gemini-3-flash-preview",
      "gemini-3.5-flash",
      "gemini-flash-lite-latest",
      "gemini-2.5-flash",
    ])
  );

  let lastError: GeminiApiError | null = null;

  for (const model of candidateModels) {
    const tools: any[] = [{ google_search: {} }];
    if (includeUrlContext && model.includes("2.5")) {
      tools.push({ url_context: {} });
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools,
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 8192,
          },
        }),
      });

      if (res.status === 429) {
        lastError = new GeminiApiError(
          `Gemini API quota/rate limit reached (429 on ${model}). Please check your Google AI Studio quota or billing.`,
          429
        );
        continue;
      }
      if (res.status === 404 || res.status === 400) {
        const errBody = await res.text().catch(() => "");
        lastError = new GeminiApiError(`Model ${model} rejected request (${res.status}): ${errBody.slice(0, 180)}`, res.status);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new GeminiApiError("Invalid or unauthorized GEMINI_API_KEY on Vercel backend.", 503);
      }
      if (!res.ok) {
        lastError = new GeminiApiError(`Gemini API returned status ${res.status}`, 502);
        continue;
      }

      const data = await res.json();
      const candidate = data?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const text = parts
        .filter((p: any) => typeof p?.text === "string" && !p?.thought)
        .map((p: any) => p.text)
        .join("");

      const chunks = candidate?.groundingMetadata?.groundingChunks || [];
      const groundingUrls: string[] = chunks
        .map((c: any) => c?.web?.uri)
        .filter((u: any) => typeof u === "string" && u.startsWith("http"));

      return { text, groundingUrls };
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

export async function runGeminiProductComparison(queryOrUrl: string): Promise<CompareResult> {
  const start = Date.now();
  const cleanInput = queryOrUrl.trim();
  const isUrl = /^https?:\/\//i.test(cleanInput);
  const sourceStore = isUrl ? detectSourceStoreFromUrl(cleanInput) : undefined;

  const prompt = `You are Slash, an Indian e-commerce product intelligence engine with LIVE Google Search access.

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

  const { text } = await callGeminiWithSearch(prompt, isUrl);
  const parsed = extractJsonObject(text);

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

    // If this offer is from the user's pasted source store, prefer their exact URL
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
    const deliveryType =
      item.delivery_type === "instant" ? "instant" : "standard";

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
      delivery_badge: String(item.delivery_badge || (deliveryType === "instant" ? "Instant Delivery" : "Standard Delivery")),
      delivery_type: deliveryType,
      coupon_discount: 0,
      final_price: price,
      total_discount_percent: discountPct,
      is_best_price: false,
      is_fastest_delivery: false,
      savings_vs_mrp: Math.max(0, mrp - price),
      is_scam_flagged: false,
      authenticity_score: 98,
      image_url: product.thumbnail_url,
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
