import { NextRequest, NextResponse } from "next/server";
import { GeminiApiError, runGeminiProductComparison } from "@/lib/gemini-compare";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const queryOrUrl = typeof body?.query_or_url === "string" ? body.query_or_url.trim() : "";

    if (!queryOrUrl) {
      return NextResponse.json(
        { detail: "Please provide a valid product URL or search term." },
        { status: 400 }
      );
    }

    const result = await runGeminiProductComparison(queryOrUrl);
    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof GeminiApiError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { detail: err?.message || "Unexpected error analyzing product." },
      { status: 500 }
    );
  }
}
