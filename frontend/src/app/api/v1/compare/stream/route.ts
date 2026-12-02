import { NextRequest } from "next/server";
import { GeminiApiError, runGeminiProductComparison } from "@/lib/gemini-compare";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  if (!q) {
    return new Response(JSON.stringify({ detail: "Query parameter 'q' is required." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(sseEvent(event, data)));
      };

      try {
        send("status", {
          message: "Analyzing product with Gemini Search...",
          step: "init",
        });

        const result = await runGeminiProductComparison(q);

        if (result.not_found && result.offers.length === 0) {
          send("not_found", {
            message: result.message || "Product could not be identified.",
          });
          controller.close();
          return;
        }

        send("product", result.product);

        for (const offer of result.offers) {
          send("store_offer", offer);
        }

        send("complete", {
          best_offer: result.best_offer || null,
          fastest_offer: result.fastest_offer || null,
          total_offers: result.offers.length,
          review_lens: result.review_lens || null,
          processing_time_ms: result.processing_time_ms,
        });
      } catch (err: any) {
        const message =
          err instanceof GeminiApiError
            ? err.message
            : err?.message || "Gemini search failed.";
        send("not_found", { message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
