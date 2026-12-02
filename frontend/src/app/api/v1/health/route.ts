import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    status: "healthy",
    app: "Slash India",
    backend: "vercel-nextjs-serverless",
    gemini_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    gemini_model: process.env.GEMINI_MODEL || "gemini-3-flash-preview",
    timestamp: Date.now(),
  });
}
