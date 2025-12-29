import { NextResponse } from "next/server";
import OpenAI from "openai";
import { toFile } from "openai/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function sanitizeSegments(segments: Array<{ start?: number; end?: number; text?: string }>) {
  return segments
    .filter((segment) => typeof segment.start === "number" && typeof segment.end === "number" && segment.text)
    .map((segment) => ({
      start: Number(segment.start ?? 0),
      end: Number(segment.end ?? 0),
      text: String(segment.text ?? ""),
    }))
    .filter((segment) => Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start);
}

export async function POST(request: Request) {
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "OPENAI_API_KEY belum disetel" }, { status: 400 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  const prompt = formData.get("prompt")?.toString().slice(0, 2000) ?? "";
  const clipStart = Number(formData.get("clipStart") ?? 0) || 0;
  const clipEnd = Number(formData.get("clipEnd") ?? 0) || 0;

  if (!(file instanceof Blob)) {
    return NextResponse.json({ error: "Tidak ada file video yang dikirim" }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const fileName = file instanceof File ? file.name : "clip.mp4";

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const openaiFile = await toFile(buffer, fileName, { type: file.type || "video/mp4" });

  try {
    const response = await openai.audio.transcriptions.create({
      file: openaiFile,
      model: "gpt-4o-mini-transcribe",
      response_format: "verbose_json",
      temperature: 0.3,
      prompt: prompt || undefined,
    });

    const segments = sanitizeSegments(response.segments ?? []);

    const clipHasWindow = clipEnd > clipStart;
    const relativeSegments = (clipHasWindow ? segments : segments).map((segment) => {
      if (!clipHasWindow) {
        return segment;
      }
      const start = Math.max(segment.start - clipStart, 0);
      const end = Math.max(Math.min(segment.end, clipEnd) - clipStart, 0);
      return { ...segment, start, end };
    });

    const filtered = relativeSegments.filter((segment) => segment.end > segment.start && segment.text.trim().length > 0);

    return NextResponse.json({
      text: response.text ?? "",
      segments: filtered.length ? filtered : segments,
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Gagal mentranskripsi audio." }, { status: 500 });
  }
}
