import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/research.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { safeLink, validResult, researchProduct } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const result = {
  status: 'needs_clarification', product: null, clarification: 'Which app?',
  facts: [], strengths: [], concerns: [], offers: [], unknowns: [], warnings: [],
  sources: [], evidence: [], search_suggestions_html: null,
  checked_at: '2026-12-02T00:00:00Z', cached: false, processing_time_ms: 1,
};

test('safe links reject executable schemes and embedded credentials', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'https://user:pass@shop.com']) assert.equal(safeLink(url), undefined);
  assert.equal(safeLink('https://shop.com/product?id=AbC'), 'https://shop.com/product?id=AbC');
});
test('valid clarification does not require a product or offers', () => assert.equal(validResult(result), true));
test('malformed nested provider data cannot reach rendering', () => {
  for (const changes of [{ facts: [null] }, { offers: [{}] }, { sources: [3] }, { status: 'identified' }, { checked_at: 'garbage' }, { warnings: [null] }]) {
    assert.equal(validResult({ ...result, ...changes }), false);
  }
});
test('request preserves case-sensitive IDs and forwards cancellation signal', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  globalThis.fetch = async (url, init) => {
    assert.equal(JSON.parse(init.body).query_or_url, 'https://shop.com/item?ID=AbC');
    assert.equal(init.signal, controller.signal);
    return Response.json(result);
  };
  try { assert.deepEqual(await researchProduct('https://shop.com/item?ID=AbC', controller.signal), result); }
  finally { globalThis.fetch = original; }
});
test('provider error detail reaches user without a second paid request', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ detail: 'Quota exceeded' }, { status: 429 }); };
  try {
    await assert.rejects(() => researchProduct('item', new AbortController().signal), /Quota exceeded/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
test('old backend contract produces a useful error', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ product: {}, offers: [] });
  try { await assert.rejects(() => researchProduct('item', new AbortController().signal), /incompatible response/); }
  finally { globalThis.fetch = original; }
});
