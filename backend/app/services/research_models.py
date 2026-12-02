"""Evidence-bearing contracts. Unknown values stay unknown."""
from typing import Literal
from pydantic import BaseModel, Field, ConfigDict


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class Citation(StrictModel):
    evidence_id: int
    excerpt: str = Field(min_length=1, max_length=1200)


class Fact(StrictModel):
    label: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1, max_length=2000)
    citations: list[Citation] = Field(min_length=1, max_length=6)


class Identity(StrictModel):
    title: str = Field(min_length=1, max_length=500)
    brand: str | None = None
    variant: str | None = None
    category: str | None = None
    citations: list[Citation] = Field(min_length=1, max_length=6)


class OfferDraft(StrictModel):
    store_name: str = Field(min_length=1, max_length=150)
    url: str = Field(max_length=3000)
    title: str = Field(min_length=1, max_length=500)
    exact_variant_match: bool
    match_reason: str = Field(max_length=1000)
    # Each optional commercial detail carries its own evidence.
    price: float | None = Field(default=None, gt=0)
    price_text: str | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    price_citations: list[Citation] = Field(default_factory=list, max_length=6)
    citations: list[Citation] = Field(min_length=1, max_length=6)


class ResearchDraft(StrictModel):
    status: Literal["identified", "needs_clarification", "not_found"]
    product: Identity | None = None
    clarification: str | None = Field(default=None, max_length=1000)
    facts: list[Fact] = Field(default_factory=list, max_length=60)
    strengths: list[Fact] = Field(default_factory=list, max_length=10)
    concerns: list[Fact] = Field(default_factory=list, max_length=10)
    offers: list[OfferDraft] = Field(default_factory=list, max_length=12)
    unknowns: list[str] = Field(default_factory=list, max_length=30)


class Source(StrictModel):
    id: int
    title: str
    url: str


class Evidence(StrictModel):
    id: int
    text: str
    source_ids: list[int]


class Offer(OfferDraft):
    purchase_url: str
    affiliate: bool
    affiliate_network: str | None = None
    checked_at: str


class ResearchResult(StrictModel):
    status: Literal["identified", "needs_clarification", "not_found"]
    product: Identity | None
    clarification: str | None = None
    facts: list[Fact] = Field(default_factory=list)
    strengths: list[Fact] = Field(default_factory=list)
    concerns: list[Fact] = Field(default_factory=list)
    offers: list[Offer] = Field(default_factory=list)
    unknowns: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    sources: list[Source] = Field(default_factory=list)
    evidence: list[Evidence] = Field(default_factory=list)
    search_suggestions_html: str | None = None
    checked_at: str
    cached: bool = False
    processing_time_ms: int = 0
