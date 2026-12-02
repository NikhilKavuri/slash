"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Search, ShoppingBag, Sparkles, X, Loader2 } from "lucide-react";
import { SlashLogo } from "@/components/SlashLogo";
import { Citation, Fact, researchProduct, ResearchResult, safeLink } from "@/lib/research";

function Citations({ items, result }: { items: Citation[]; result: ResearchResult }) {
  const ids = Array.from(new Set(items.flatMap(c => result.evidence.find(e => e.id === c.evidence_id)?.source_ids || [])));
  return <span className="inline-flex flex-wrap gap-2 ml-2">{ids.map(id => {
    const source = result.sources.find(s => s.id === id);
    return source && <a key={id} href={safeLink(source.url)} target="_blank" rel="noopener noreferrer" title={source.title} className="text-sm text-emerald-800 underline underline-offset-4">[{id + 1}]</a>;
  })}</span>;
}

function Facts({ title, items, result }: { title: string; items: Fact[]; result: ResearchResult }) {
  if (!items.length) return null;
  return <section className="rounded-2xl border border-zinc-200 bg-white p-6">
    <h2 className="text-xl font-bold mb-5">{title}</h2>
    <dl className="space-y-5">{items.map((fact, i) => <div key={i}>
      <dt className="font-semibold">{fact.label}</dt>
      <dd className="mt-1 text-zinc-600 leading-relaxed break-words">{fact.value}<Citations items={fact.citations} result={result} /></dd>
    </div>)}</dl>
  </section>;
}

export default function HomePage() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => { generation.current++; controller.current?.abort(); }, []);
  useEffect(() => { if (result) resultHeading.current?.focus(); }, [result]);

  function cancel() {
    generation.current++;
    controller.current?.abort();
    setLoading(false);
  }
  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    controller.current?.abort();
    const current = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    const timeout = setTimeout(() => abort.abort(), 190000);
    setLoading(true); setError(""); setResult(null); setSubmitted(query.trim());
    try {
      const response = await researchProduct(query.trim(), abort.signal);
      if (generation.current === current) setResult(response);
    } catch (err) {
      if (generation.current === current) setError(abort.signal.aborted
        ? "Research timed out. Try again with a more specific description."
        : err instanceof Error ? err.message : "Research is unavailable. Please retry.");
    } finally {
      clearTimeout(timeout);
      if (generation.current === current) setLoading(false);
    }
  }

  return <div className="min-h-screen bg-zinc-50 text-zinc-950">
    <header className="max-w-6xl mx-auto px-5 sm:px-8 py-6 flex items-center justify-between">
      <a href="/" aria-label="Slash home" className="flex items-center gap-3"><SlashLogo /><span className="text-2xl font-black tracking-tight">slash<span className="text-emerald-600">.</span></span></a>
      <span className="text-sm text-zinc-500">Research before checkout</span>
    </header>
    <main className="max-w-6xl mx-auto px-5 sm:px-8 pb-16">
      <section className="py-12 sm:py-20 max-w-3xl">
        <p className="flex items-center gap-2 text-emerald-700 font-semibold mb-5"><Sparkles size={18} /> Your product, investigated.</p>
        <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.08]">Know what you’re buying.<br /><span className="text-emerald-700">Then find where to buy.</span></h1>
        <p className="text-lg text-zinc-600 mt-6 max-w-2xl leading-relaxed">Paste a product link, an ID with its app name, or a description. Explore the details, compare sources, and find matching store listings.</p>
      </section>
      <form onSubmit={search} className="rounded-2xl border border-zinc-300 bg-white p-4 sm:p-6 shadow-sm">
        <label htmlFor="product-query" className="block font-semibold mb-3">What are you looking at?</label>
        <textarea id="product-query" value={query} onChange={e => setQuery(e.target.value)} maxLength={3000} required rows={3}
          placeholder="Product URL, app + product ID, or name + model + size / colour…"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 p-3 focus:outline-none focus:ring-2 focus:ring-emerald-600 resize-y" />
        <div className="flex flex-wrap items-center justify-between gap-4 mt-4">
          <p className="text-sm text-zinc-500">Exact variants help keep comparisons useful.</p>
          <div className="flex gap-3">{loading && <button type="button" onClick={cancel} className="px-4 py-3 rounded-xl border border-zinc-300 flex gap-2 items-center"><X size={16} />Cancel</button>}
            <button type="submit" disabled={loading || !query.trim()} className="bg-zinc-950 text-white rounded-xl px-6 py-3 font-semibold flex gap-2 items-center disabled:opacity-50 hover:bg-emerald-800">{loading ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}{loading ? "Researching" : "Research product"}</button>
          </div>
        </div>
      </form>
      {loading && <div role="status" className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900">Searching sources, checking product identity, and assembling cited details. This can take a minute.</div>}
      {error && <div role="alert" className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-5"><p className="font-semibold">Research couldn’t finish</p><p className="mt-1">{error}</p><p className="mt-2 text-sm">Your input is still above. You can edit it and try again.</p></div>}
      {!result && !loading && <div className="grid sm:grid-cols-3 gap-5 mt-10">
        {[{ icon: Search, title: "Identify the exact item", text: "Resolve links and descriptions. Ambiguous products need a little more context." },
          { icon: BookOpen, title: "See the evidence", text: "Explore specifications, strengths, limitations, and the sources behind them." },
          { icon: ShoppingBag, title: "Compare your options", text: "Open matching listings. Missing prices stay unknown; checkout confirms the final total." }].map(item => <section key={item.title} className="p-6 border border-zinc-200 rounded-2xl"><item.icon className="text-emerald-700 mb-4" /><h2 className="font-bold mb-2">{item.title}</h2><p className="text-zinc-600 leading-relaxed">{item.text}</p></section>)}
      </div>}
      {result && <div className="space-y-6 mt-10">
        <section className="rounded-2xl bg-zinc-950 text-white p-6 sm:p-8">
          <p className="text-sm text-emerald-300 mb-3">{result.cached ? "Recent research" : "Research results"} · {new Date(result.checked_at).toLocaleString()}</p>
          <h2 ref={resultHeading} tabIndex={-1} className="text-2xl sm:text-3xl font-bold break-words outline-none">{result.product?.title || (result.status === "needs_clarification" ? "Let’s identify the right product" : "Not enough evidence yet")}</h2>
          {result.product && <><p className="mt-3 text-zinc-300">{[result.product.brand, result.product.variant, result.product.category].filter(Boolean).join(" · ")}</p><div className="mt-3 bg-white inline-block rounded-lg px-2 py-1"><Citations items={result.product.citations} result={result} /></div></>}
          {result.clarification && <p className="mt-4 text-zinc-200 leading-relaxed">{result.clarification}</p>}
          <p className="mt-5 text-sm text-zinc-400 break-words">Input: {submitted}</p>
        </section>
        {result.warnings.length > 0 && <aside className="p-5 rounded-xl border border-amber-200 bg-amber-50 space-y-2">{result.warnings.map((w, i) => <p key={i}>{w}</p>)}</aside>}
        <Facts title="Product details" items={result.facts} result={result} />
        <div className="grid md:grid-cols-2 gap-6"><Facts title="Reported strengths" items={result.strengths} result={result} /><Facts title="Limitations & things to consider" items={result.concerns} result={result} /></div>
        {result.product && <section className="rounded-2xl border border-zinc-200 bg-white p-6">
          <h2 className="text-xl font-bold">Where to buy</h2>
          <p className="text-zinc-600 mt-2 mb-6">Observed listing prices, grouped by currency. Confirm availability, seller, delivery, and the total at checkout.</p>
          {!result.offers.length && <p className="p-4 bg-zinc-50 rounded-xl">No supported purchase listings were found for this exact variant.</p>}
          <div className="grid md:grid-cols-2 gap-4">{result.offers.map(offer => <article key={offer.url} className="border border-zinc-200 rounded-xl p-5 flex flex-col gap-3">
            <h3 className="font-bold text-lg break-words">{offer.store_name}</h3><p className="text-zinc-600 break-words">{offer.title}</p>
            <p className="text-2xl font-bold">{offer.price !== null && offer.currency ? `${offer.currency} ${offer.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "Price unavailable"}</p>
            <p className="text-sm text-zinc-600">{offer.match_reason}<Citations items={[...offer.citations, ...offer.price_citations]} result={result} /></p>
            <a href={safeLink(offer.purchase_url)} target="_blank" rel={offer.affiliate ? "sponsored noopener noreferrer" : "noopener noreferrer"} className="mt-auto block rounded-xl bg-emerald-700 text-white px-4 py-3 text-center font-semibold">View at {offer.store_name}</a>
            <p className="text-sm text-zinc-500">{offer.affiliate ? "Affiliate link · We may earn a commission on qualifying purchases." : "Direct store link · Affiliate tracking is not configured."}</p>
          </article>)}</div>
        </section>}
        {result.unknowns.length > 0 && <section className="p-6 border border-zinc-200 rounded-2xl"><h2 className="text-xl font-bold mb-3">What we couldn’t establish</h2><ul className="list-disc pl-5 space-y-2 text-zinc-600">{result.unknowns.map((u, i) => <li key={i}>{u}</li>)}</ul></section>}
        <section className="p-6 border border-zinc-200 rounded-2xl bg-white"><h2 className="text-xl font-bold mb-4">Sources & research evidence</h2><p className="text-zinc-600 mb-4">AI summaries can contain errors. Citations show the sources used; they are not a guarantee of product authenticity.</p>
          <ol className="space-y-3">{result.sources.map(source => <li key={source.id} className="break-words"><a href={safeLink(source.url)} target="_blank" rel="noopener noreferrer" className="text-emerald-800 underline underline-offset-4">[{source.id + 1}] {source.title}</a></li>)}</ol>
          <details className="mt-6"><summary className="cursor-pointer font-semibold">Inspect cited research passages</summary><div className="space-y-4 mt-4">{result.evidence.map(e => <p key={e.id} className="p-4 bg-zinc-50 rounded-xl text-sm text-zinc-600 break-words">{e.text}</p>)}</div></details>
          {result.search_suggestions_html && <iframe title="Google Search suggestions" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={result.search_suggestions_html} className="w-full mt-4 border-0 h-40" />}
        </section>
      </div>}
    </main>
    <footer className="max-w-6xl mx-auto px-5 sm:px-8 py-8 border-t border-zinc-200 text-sm text-zinc-500 leading-relaxed">Slash researches publicly available sources. Coverage varies by product and store. Some purchase links are affiliate links, clearly marked where used. Prices may change, and affiliate commissions depend on the partner’s qualifying-purchase rules.</footer>
  </div>;
}
