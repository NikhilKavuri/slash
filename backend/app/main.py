import asyncio
import hashlib
import json
import logging
import time
from collections import OrderedDict, deque
from fastapi import FastAPI, HTTPException, Request, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from app.core.config import settings
from app.services.research import research, ResearchError
from app.services.research_models import ResearchResult
from app.services.url_policy import public_url

logger = logging.getLogger(__name__)
app = FastAPI(title=settings.APP_NAME, version="2.0.0")
app.add_middleware(CORSMiddleware, allow_origins=[settings.FRONTEND_URL.rstrip("/")],
                   allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


class CompareRequest(BaseModel):
    query_or_url: str = Field(min_length=1, max_length=3000)

    @field_validator("query_or_url")
    @classmethod
    def clean(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Enter a product link, ID with app name, or description.")
        if len(value.split()) == 1 and "://" in value and not public_url(value):
            raise ValueError("Enter a public HTTP or HTTPS product link.")
        return value


# Bounded process-local safeguards. A global request budget remains effective
# even when a reverse proxy hides client addresses. See README for multi-worker limits.
_requests: deque[float] = deque()
_results: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_active = 0


@app.middleware("http")
async def request_guard(request: Request, call_next):
    if request.method == "POST":
        # Read incrementally so missing/forged Content-Length cannot bypass the cap.
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 16000:
                return JSONResponse({"detail": "Request is too large."}, status_code=413)
        request._body = bytes(body)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = "no-store"
    return response


def admit():
    now = time.monotonic()
    while _requests and _requests[0] <= now - 60:
        _requests.popleft()
    if len(_requests) >= settings.RESEARCH_PER_MINUTE:
        raise HTTPException(429, "Research is busy. Try again in a minute.", headers={"Retry-After": "60"})
    _requests.append(now)


async def run_research(query: str) -> ResearchResult:
    global _active
    # Preserve case-sensitive URL IDs and query parameters.
    key = hashlib.sha256(query.encode()).hexdigest()
    cached = _results.get(key)
    if cached and cached[0] > time.monotonic():
        result = ResearchResult.model_validate(cached[1])
        result.cached = True
        return result
    if _active >= settings.MAX_CONCURRENT_RESEARCH:
        raise ResearchError("All research slots are busy. Please retry shortly.", 429)
    _active += 1
    try:
        result = await asyncio.wait_for(research(query), timeout=settings.RESEARCH_TIMEOUT_SECONDS)
        if result.status == "identified" and settings.CACHE_TTL_SECONDS:
            _results[key] = (time.monotonic() + settings.CACHE_TTL_SECONDS, result.model_dump())
            _results.move_to_end(key)
            while len(_results) > 64:
                _results.popitem(last=False)
        return result
    except asyncio.TimeoutError:
        raise ResearchError("Research took too long. Please retry with a more specific product description.", 504) from None
    finally:
        _active -= 1


@app.exception_handler(ResearchError)
async def research_error(request: Request, error: ResearchError):
    return JSONResponse({"detail": str(error)}, status_code=error.status)


@app.get("/")
@app.get("/health")
@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "research_configured": bool(settings.GEMINI_API_KEY),
            "version": "2.0.0", "affiliate_configured": bool(settings.AMAZON_AFFILIATE_TAG or settings.AFFILIATE_LINKS)}


@app.post("/compare", response_model=ResearchResult)
@app.post("/v1/compare", response_model=ResearchResult)
@app.post("/api/v1/compare", response_model=ResearchResult)
async def compare(req: CompareRequest, request: Request):
    admit()
    task = asyncio.create_task(run_research(req.query_or_url))
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=1)
            if not task.done() and await request.is_disconnected():
                raise HTTPException(499, "Research cancelled by client.")
        return await task
    finally:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@app.get("/compare/stream")
@app.get("/v1/compare/stream")
@app.get("/api/v1/compare/stream")
async def compare_stream(request: Request, q: str = Query(min_length=1, max_length=3000)):
    try:
        query = CompareRequest(query_or_url=q).query_or_url
    except ValueError:
        raise HTTPException(422, "Enter a public product link, ID with app name, or description.") from None
    admit()
    async def events():
        task = asyncio.create_task(run_research(query))
        try:
            yield 'event: status\ndata: {"message":"Researching sources and matching the exact product…"}\n\n'
            while not task.done():
                if await request.is_disconnected():
                    return
                await asyncio.wait({task}, timeout=5)
                if not task.done():
                    yield ": researching\n\n"
            result = await task
            yield "event: complete\ndata: " + result.model_dump_json() + "\n\n"
        except ResearchError as error:
            yield "event: research_error\ndata: " + json.dumps({"message": str(error), "status": error.status}) + "\n\n"
        except Exception:
            logger.exception("Research stream failed")
            yield 'event: research_error\ndata: {"message":"Research could not finish. Please retry."}\n\n'
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"})


@app.get("/api/v1/trending")
async def trending():
    # Old catalog rows include seeded/fabricated prices. Never surface those as live.
    return []
