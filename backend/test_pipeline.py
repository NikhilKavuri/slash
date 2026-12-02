"""Offline regression suite: no API spend, no fabricated data in production."""
import asyncio
import json
import unittest
import httpx
from unittest.mock import AsyncMock, patch
from fastapi import HTTPException
from fastapi.testclient import TestClient
from app import main
from app.core.config import settings
from app.services.affiliate_router import purchase_link
from app.services.research import extract_evidence, validate_result, ResearchError, research, generate, contains_url, contains_amount
from app.services.research_models import ResearchDraft, Source, Evidence, ResearchResult
from app.services.url_policy import public_url

STAMP = "2026-12-01T12:00:00+00:00"
URL = "https://shop.example.com/product?id=AbC123"
TEXT = "Example Widget blue 128 GB costs INR 12,345 at " + URL


def citation(text=TEXT, evidence_id=0):
    return {"evidence_id": evidence_id, "excerpt": text}


def fixture():
    return {
        "status": "identified", "product": {"title": "Example Widget", "variant": "blue 128 GB", "citations": [citation()]},
        "facts": [{"label": "Storage", "value": "128 GB", "citations": [citation()]}],
        "offers": [{"store_name": "Example store", "title": "Example Widget blue 128 GB", "url": URL,
                    "exact_variant_match": True, "match_reason": "Same colour and capacity",
                    "price": 12345, "price_text": "12,345", "currency": "INR",
                    "citations": [citation()], "price_citations": [citation()]}],
    }


def validated(data=None):
    return validate_result(ResearchDraft.model_validate(data or fixture()),
        [Source(id=0, title="Example store", url=URL)],
        [Evidence(id=0, text=TEXT, source_ids=[0])], STAMP)


class EvidenceTests(unittest.TestCase):
    def test_valid_evidence_and_no_default_ratings(self):
        result = validated()
        self.assertEqual(result.offers[0].price, 12345)
        self.assertNotIn("rating", result.offers[0].model_dump())
        self.assertNotIn("mrp", result.offers[0].model_dump())

    def test_fabricated_fact_dropped(self):
        data = fixture()
        data["facts"][0]["citations"] = [citation("fake warranty")]
        self.assertEqual(validated(data).facts, [])

    def test_invalid_identity_demands_clarification(self):
        data = fixture()
        data["product"]["citations"] = [citation(evidence_id=999)]
        result = validated(data)
        self.assertEqual(result.status, "needs_clarification")
        self.assertFalse(result.offers)

    def test_wrong_variant_and_invented_link_dropped(self):
        for changes in ({"exact_variant_match": False}, {"url": "https://other.example.com/invented"}, {"url": "javascript:alert(1)"}):
            data = fixture()
            data["offers"][0].update(changes)
            self.assertEqual(validated(data).offers, [])

    def test_missing_or_inconsistent_price_becomes_unknown(self):
        for changes in ({"price": None}, {"price_text": "999"}, {"price": 999}, {"currency": "USD"}, {"price_citations": []}):
            data = fixture()
            data["offers"][0].update(changes)
            result = validated(data)
            self.assertIsNone(result.offers[0].price)
            self.assertIsNone(result.offers[0].currency)

    def test_no_offers_does_not_hide_product_research(self):
        data = fixture()
        data["offers"] = []
        result = validated(data)
        self.assertEqual(result.status, "identified")
        self.assertTrue(result.facts)

    def test_ambiguous_id_never_gets_offers(self):
        data = fixture()
        data["status"] = "needs_clarification"
        data["clarification"] = "Which app uses ID 123?"
        result = validated(data)
        self.assertIsNone(result.product)
        self.assertFalse(result.offers)

    def test_grounding_requires_claim_level_support(self):
        candidate = {"groundingMetadata": {"groundingChunks": [{"web": {"uri": URL, "title": "Store"}}],
            "groundingSupports": [{"segment": {"text": TEXT}, "groundingChunkIndices": [0, 99]}]}}
        sources, evidence = extract_evidence(candidate)
        self.assertEqual(evidence[0].source_ids, [0])
        candidate["groundingMetadata"]["groundingSupports"] = []
        self.assertEqual(extract_evidence(candidate)[1], [])

    def test_malformed_grounding_is_ignored(self):
        for metadata in (3, {"groundingChunks": [None]}, {"groundingSupports": [3]}, {"groundingSupports": [{"segment": 2}]}):
            self.assertEqual(extract_evidence({"groundingMetadata": metadata})[1], [])

    def test_amount_and_url_prefixes_are_not_evidence(self):
        self.assertFalse(contains_amount("Price INR 12345", "12"))
        self.assertFalse(contains_amount("Price INR 12,345", "345"))
        self.assertFalse(contains_url("https://shop.com/product12345", "https://shop.com/product123"))
        self.assertTrue(contains_url("[Buy](https://shop.com/item)", "https://shop.com/item"))

    def test_url_policy(self):
        for url in ("http://127.0.0.1/x", "http://169.254.169.254/x", "http://[::1]/", "file:///etc/passwd", "https://localhost/x", "https://user:pass@shop.com/x", "https://shop.com:8443/x"):
            self.assertIsNone(public_url(url), url)
        self.assertEqual(public_url(URL), URL)

    def test_affiliate_exact_domains_and_query_preservation(self):
        with patch.object(settings, "AMAZON_AFFILIATE_TAG", "my-account-21"), patch.object(settings, "AFFILIATE_LINKS", {}):
            link, tracked, _ = purchase_link("https://www.amazon.in/dp/AbC?tag=old&variant=blue")
            self.assertTrue(tracked)
            self.assertIn("tag=my-account-21", link)
            self.assertIn("variant=blue", link)
            self.assertNotIn("old", link)
            self.assertFalse(purchase_link("https://amazon.in.evil.com/x")[1])
        with patch.object(settings, "AMAZON_AFFILIATE_TAG", ""), patch.object(settings, "AFFILIATE_LINKS", {}):
            self.assertFalse(purchase_link("https://amazon.in/dp/AbC")[1])

    def test_configured_partner_encodes_target(self):
        with patch.object(settings, "AFFILIATE_LINKS", {"shop.example.com": "https://partner.example.com/click?publisher=mine&url={url}"}):
            link, tracked, _ = purchase_link(URL)
            self.assertTrue(tracked)
            self.assertIn("https%3A%2F%2Fshop.example.com", link)


class ProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_provider_statuses_retry_only_transient_failures(self):
        client_type = httpx.AsyncClient
        for status, expected, attempts in ((401, 503, 1), (404, 503, 1), (429, 429, 2), (503, 502, 2)):
            calls = []
            def handler(request):
                calls.append(request)
                return httpx.Response(status, json={"error": {"message": "private diagnostic"}})
            def client(**kwargs):
                return client_type(transport=httpx.MockTransport(handler))
            with patch.object(settings, "GEMINI_API_KEY", "test-key"), patch("app.services.research.httpx.AsyncClient", client), patch("app.services.research.asyncio.sleep", AsyncMock()):
                with self.assertRaises(ResearchError) as caught:
                    await generate("test", grounded=True)
                self.assertEqual(caught.exception.status, expected)
                self.assertEqual(len(calls), attempts)
                self.assertNotIn("private diagnostic", str(caught.exception))

    async def test_truncated_provider_output_is_rejected(self):
        client_type = httpx.AsyncClient
        def client(**kwargs):
            return client_type(transport=httpx.MockTransport(lambda request: httpx.Response(200, json={"candidates": [{"finishReason": "MAX_TOKENS"}]})))
        with patch.object(settings, "GEMINI_API_KEY", "test-key"), patch("app.services.research.httpx.AsyncClient", client):
            with self.assertRaises(ResearchError):
                await generate("test")

    async def test_missing_key_fails_without_guesses(self):
        with patch.object(settings, "GEMINI_API_KEY", ""):
            with self.assertRaises(ResearchError) as caught:
                await research("an unknown product")
            self.assertEqual(caught.exception.status, 503)

    async def test_ungrounded_response_never_gets_synthesized(self):
        with patch("app.services.research.generate", AsyncMock(return_value={})) as provider:
            with self.assertRaises(ResearchError):
                await research("123456")
            self.assertEqual(provider.await_count, 1)

    async def test_end_to_end_grounded_synthesis(self):
        grounded = {"groundingMetadata": {"groundingChunks": [{"web": {"uri": URL}}],
            "groundingSupports": [{"segment": {"text": TEXT}, "groundingChunkIndices": [0]}]}}
        structured = {"content": {"parts": [{"text": json.dumps(fixture())}]}}
        with patch("app.services.research.generate", AsyncMock(side_effect=[grounded, structured])):
            result = await research(URL)
        self.assertEqual(len(result.offers), 1)

    async def test_malformed_json_fails(self):
        grounded = {"groundingMetadata": {"groundingChunks": [{"web": {"uri": URL}}],
            "groundingSupports": [{"segment": {"text": TEXT}, "groundingChunkIndices": [0]}]}}
        with patch("app.services.research.generate", AsyncMock(side_effect=[grounded, {"content": {"parts": [{"text": "broken"}]}}])):
            with self.assertRaises(ResearchError):
                await research(URL)

    async def test_timeout_releases_slot(self):
        async def slow(query):
            await asyncio.sleep(2)
        with patch("app.main.research", slow), patch.object(settings, "RESEARCH_TIMEOUT_SECONDS", 0.01):
            with self.assertRaises(ResearchError) as caught:
                await main.run_research("timeout-fixture")
            self.assertEqual(caught.exception.status, 504)
            self.assertEqual(main._active, 0)

    async def test_disconnected_client_cancels_paid_work(self):
        cancelled = asyncio.Event()
        async def slow(query):
            try:
                await asyncio.sleep(30)
            finally:
                cancelled.set()
        main._requests.clear()
        request = AsyncMock()
        request.is_disconnected.return_value = True
        with patch("app.main.research", slow):
            with self.assertRaises(HTTPException) as caught:
                await main.compare(main.CompareRequest(query_or_url="disconnect-fixture"), request)
            self.assertEqual(caught.exception.status_code, 499)
            self.assertTrue(cancelled.is_set())
            self.assertEqual(main._active, 0)


class ApiTests(unittest.TestCase):
    def setUp(self):
        main._requests.clear()
        main._results.clear()
        self.client = TestClient(main.app)

    def test_bad_input_and_size_limit(self):
        for body in ({"query_or_url": " "}, {"query_or_url": "http://localhost/"}, {"query_or_url": "x" * 3001}, {}):
            self.assertEqual(self.client.post("/api/v1/compare", json=body).status_code, 422)
        self.assertEqual(self.client.post("/api/v1/compare", content="x" * 17000).status_code, 413)

    def test_shared_app_text_is_accepted_as_product_information(self):
        with patch("app.main.research", AsyncMock(return_value=validated())) as worker:
            query = "Check this item: " + URL + " in blue"
            response = self.client.post("/api/v1/compare", json={"query_or_url": query})
            self.assertEqual(response.status_code, 200)
            worker.assert_awaited_once_with(query)

    def test_json_and_stream_share_same_result(self):
        with patch("app.main.research", AsyncMock(return_value=validated())) as worker:
            response = self.client.post("/api/v1/compare", json={"query_or_url": URL})
            self.assertEqual(response.status_code, 200)
            stream = self.client.get("/api/v1/compare/stream", params={"q": URL})
            self.assertIn("event: complete", stream.text)
            data = json.loads(stream.text.split("event: complete\ndata: ")[1].strip())
            self.assertEqual(data["product"], response.json()["product"])
            self.assertTrue(data["cached"])
            self.assertEqual(worker.await_count, 1)

    def test_stream_error_is_explicit(self):
        with patch("app.main.research", AsyncMock(side_effect=ResearchError("Busy", 429))):
            stream = self.client.get("/api/v1/compare/stream", params={"q": "widget"})
            self.assertIn("event: research_error", stream.text)
            self.assertNotIn("event: complete", stream.text)

    def test_rate_limit(self):
        with patch.object(settings, "RESEARCH_PER_MINUTE", 1), patch("app.main.research", AsyncMock(return_value=validated())):
            self.assertEqual(self.client.post("/api/v1/compare", json={"query_or_url": "widget"}).status_code, 200)
            self.assertEqual(self.client.post("/api/v1/compare", json={"query_or_url": "widget"}).status_code, 429)

    def test_url_case_not_collapsed_in_cache(self):
        with patch("app.main.research", AsyncMock(return_value=validated())) as worker:
            for query in (URL, URL.lower()):
                self.client.post("/api/v1/compare", json={"query_or_url": query})
            self.assertEqual(worker.await_count, 2)

    def test_unconfigured_response_and_cors(self):
        with patch.object(settings, "GEMINI_API_KEY", ""):
            response = self.client.post("/api/v1/compare", json={"query_or_url": "widget"})
            self.assertEqual(response.status_code, 503)
        response = self.client.get("/api/v1/health", headers={"Origin": "https://unrelated.example.com"})
        self.assertNotIn("access-control-allow-origin", response.headers)


if __name__ == "__main__":
    unittest.main()
