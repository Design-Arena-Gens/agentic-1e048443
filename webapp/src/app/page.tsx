"use client";

import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./page.module.css";

type SubtitleSegment = {
  id: string;
  start: number;
  end: number;
  text: string;
};

type CaptionStyle = {
  fontSize: number;
  primaryColor: string;
  primaryOpacity: number;
  outlineColor: string;
  outlineOpacity: number;
  backgroundColor: string;
  backgroundOpacity: number;
  alignment: "top" | "middle" | "bottom";
  bold: boolean;
};

const defaultStyle: CaptionStyle = {
  fontSize: 48,
  primaryColor: "#ffffff",
  primaryOpacity: 0,
  outlineColor: "#050505",
  outlineOpacity: 0.7,
  backgroundColor: "#000000",
  backgroundOpacity: 0.35,
  alignment: "bottom",
  bold: true,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function secondsToTimestamp(value: number) {
  const msValue = Math.max(0, Math.round(value * 1000));
  const hours = Math.floor(msValue / 3_600_000);
  const minutes = Math.floor((msValue % 3_600_000) / 60_000);
  const seconds = Math.floor((msValue % 60_000) / 1000);
  const milliseconds = msValue % 1000;
  const format = (num: number, size: number) => num.toString().padStart(size, "0");
  return `${format(hours, 2)}:${format(minutes, 2)}:${format(seconds, 2)},${format(milliseconds, 3)}`;
}

function buildSrt(segments: SubtitleSegment[]) {
  if (!segments.length) {
    return "";
  }

  return segments
    .map((segment, index) => {
      const safeText = segment.text.replace(/\r?\n/g, "\n").trim() || " ";
      return [
        String(index + 1),
        `${secondsToTimestamp(segment.start)} --> ${secondsToTimestamp(segment.end)}`,
        safeText,
        "",
      ].join("\n");
    })
    .join("\n");
}

function toAssColor(hex: string, opacity: number) {
  const normalized = /^#([0-9a-fA-F]{6})$/.exec(hex)?.[1] ?? "ffffff";
  const r = normalized.substring(0, 2);
  const g = normalized.substring(2, 4);
  const b = normalized.substring(4, 6);
  const alpha = clamp(Math.round(opacity * 255), 0, 255);
  const alphaHex = alpha.toString(16).padStart(2, "0").toUpperCase();
  return `&H${alphaHex}${b.toUpperCase()}${g.toUpperCase()}${r.toUpperCase()}`;
}

function formatProgress(progress: number) {
  return `${Math.round(progress * 100)}%`;
}

function createSegment(start: number, end: number, text = "Tulis caption di sini") {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    start,
    end,
    text,
  } satisfies SubtitleSegment;
}

export default function Home() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>("");
  const [resultUrl, setResultUrl] = useState<string>("");
  const [duration, setDuration] = useState<number>(0);
  const [clipStart, setClipStart] = useState<number>(0);
  const [clipEnd, setClipEnd] = useState<number>(0);
  const [segments, setSegments] = useState<SubtitleSegment[]>([]);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(defaultStyle);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("Unggah video untuk mulai");
  const [logs, setLogs] = useState<string[]>([]);
  const [transcriptionPrompt, setTranscriptionPrompt] = useState("");

  const ffmpegRef = useRef<FFmpeg | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const clipDuration = useMemo(() => Math.max(clipEnd - clipStart, 0), [clipEnd, clipStart]);

  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
      if (resultUrl) {
        URL.revokeObjectURL(resultUrl);
      }
    };
  }, [resultUrl, videoUrl]);

  useEffect(() => {
    if (!videoFile) {
      setSegments([]);
      return;
    }
    setSegments([createSegment(0, 4)]);
  }, [videoFile]);

  const ensureFfmpeg = useCallback(async () => {
    if (ffmpegRef.current) {
      if (!ffmpegRef.current.loaded) {
        setStatusMessage("Memuat mesin pemroses video...");
        await ffmpegRef.current.load();
      }
      return ffmpegRef.current;
    }

    setStatusMessage("Menginisialisasi mesin ffmpeg...");
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const ffmpegInstance = new FFmpeg();
    ffmpegInstance.on("log", ({ message }) => {
      setLogs((prev) => {
        const next = [...prev, message];
        return next.slice(-80);
      });
    });
    ffmpegInstance.on("progress", ({ progress: value }) => {
      setProgress(value);
    });
    await ffmpegInstance.load();
    ffmpegRef.current = ffmpegInstance;
    return ffmpegInstance;
  }, []);

  const handleFileSelect = useCallback((files: FileList | null) => {
    const file = files?.[0];
    if (!file) {
      return;
    }
    if (!file.type.startsWith("video")) {
      setStatusMessage("Silakan pilih file video.");
      return;
    }
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
    }
    setVideoFile(file);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setResultUrl("");
    setClipStart(0);
    setClipEnd(0);
    setDuration(0);
    setStatusMessage("Video siap diputar. Tentukan durasi klip.");
  }, [videoUrl]);

  const handleVideoLoaded = useCallback(() => {
    if (!videoRef.current) {
      return;
    }
    const metaDuration = videoRef.current.duration;
    if (!Number.isFinite(metaDuration)) {
      return;
    }
    setDuration(metaDuration);
    setClipStart(0);
    setClipEnd(metaDuration);
    setSegments((prev) => {
      if (!prev.length) {
        return [createSegment(0, Math.min(4, metaDuration || 4))];
      }
      return prev.map((segment, index) => {
        if (index !== 0) {
          return segment;
        }
        return {
          ...segment,
          start: 0,
          end: Math.min(segment.end || 4, metaDuration),
        };
      });
    });
  }, []);

  const getNormalizedSegments = useCallback(() => {
    if (!clipDuration) {
      return [] as SubtitleSegment[];
    }
    return segments
      .map((segment) => {
        const start = clamp(Number(segment.start) || 0, 0, clipDuration);
        const requestedEnd = Number(segment.end) || 0;
        const safeEnd = clamp(Math.max(requestedEnd, start + 0.08), 0, clipDuration);
        return {
          ...segment,
          start,
          end: safeEnd,
          text: segment.text.trim(),
        };
      })
      .filter((segment) => segment.text.length > 0)
      .sort((a, b) => a.start - b.start);
  }, [clipDuration, segments]);

  const buildForceStyleString = useCallback(() => {
    const alignmentLookup: Record<CaptionStyle["alignment"], number> = {
      bottom: 2,
      middle: 5,
      top: 8,
    };
    const parts = [
      `Fontname=Inter`,
      `Fontsize=${captionStyle.fontSize}`,
      `PrimaryColour=${toAssColor(captionStyle.primaryColor, captionStyle.primaryOpacity)}`,
      `OutlineColour=${toAssColor(captionStyle.outlineColor, captionStyle.outlineOpacity)}`,
      `BackColour=${toAssColor(captionStyle.backgroundColor, captionStyle.backgroundOpacity)}`,
      `BorderStyle=3`,
      `Alignment=${alignmentLookup[captionStyle.alignment]}`,
      `Outline=2`,
      `Shadow=0`,
    ];
    if (captionStyle.bold) {
      parts.push("Bold=1");
    }
    return parts.join(",");
  }, [captionStyle]);

  const handleGenerateClip = useCallback(async () => {
    if (!videoFile) {
      setStatusMessage("Pilih video terlebih dahulu.");
      return;
    }
    if (!clipDuration) {
      setStatusMessage("Durasi klip tidak valid.");
      return;
    }
    setIsProcessing(true);
    setProgress(0);
    setStatusMessage("Menyiapkan data untuk dirender...");

    try {
      const ffmpeg = await ensureFfmpeg();
      const normalizedSegments = getNormalizedSegments();

      const safeBaseName = videoFile.name.split(".").shift() ?? "video";
      const extension = videoFile.name.split(".").pop() ?? "mp4";
      const inputName = `input.${extension}`;
      const outputName = `${safeBaseName}-clip.mp4`;

      await ffmpeg.writeFile(inputName, await fetchFile(videoFile));

      if (normalizedSegments.length) {
        const srtContent = buildSrt(normalizedSegments);
        await ffmpeg.writeFile("captions.srt", new TextEncoder().encode(srtContent));
        await ffmpeg.writeFile("Inter-Regular.ttf", await fetchFile("/fonts/Inter-Regular.ttf"));
      }

      const filter = normalizedSegments.length
        ? `scale=trunc(iw/2)*2:trunc(ih/2)*2,subtitles=captions.srt:fontsdir=.:force_style='${buildForceStyleString()}'`
        : `scale=trunc(iw/2)*2:trunc(ih/2)*2`;

      const baseArgs = [
        "-ss",
        clipStart.toFixed(3),
        "-i",
        inputName,
        "-t",
        clipDuration.toFixed(3),
        "-vf",
        filter,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        outputName,
      ];

      setStatusMessage("Merender klip (profil H.264)...");

      try {
        await ffmpeg.exec(baseArgs);
      } catch (primaryError) {
        if (normalizedSegments.length) {
          await ffmpeg.deleteFile("captions.srt").catch(() => undefined);
          await ffmpeg.deleteFile("Inter-Regular.ttf").catch(() => undefined);
        }
        throw primaryError;
      }

      const fileData = await ffmpeg.readFile(outputName);
      const binary =
        typeof fileData === "string"
          ? new TextEncoder().encode(fileData)
          : fileData;
      const payload =
        binary.byteOffset === 0 && binary.byteLength === binary.buffer.byteLength
          ? binary
          : binary.slice();
      const view = new Uint8Array(payload.length);
      view.set(payload);
      const blob = new Blob([view], { type: "video/mp4" });
      const generatedUrl = URL.createObjectURL(blob);

      setResultUrl((prev) => {
        if (prev) {
          URL.revokeObjectURL(prev);
        }
        return generatedUrl;
      });
      setStatusMessage("Klip berhasil dibuat. Siap diunduh!");
      setProgress(1);

      await ffmpeg.deleteFile(inputName).catch(() => undefined);
      await ffmpeg.deleteFile(outputName).catch(() => undefined);
      if (normalizedSegments.length) {
        await ffmpeg.deleteFile("captions.srt").catch(() => undefined);
        await ffmpeg.deleteFile("Inter-Regular.ttf").catch(() => undefined);
      }
    } catch (error) {
      console.error(error);
      setStatusMessage("Proses gagal. Periksa subtitle atau format video Anda.");
    } finally {
      setIsProcessing(false);
    }
  }, [videoFile, clipDuration, ensureFfmpeg, getNormalizedSegments, clipStart, buildForceStyleString]);

  const handleDownloadSrt = useCallback(() => {
    const normalized = getNormalizedSegments();
    if (!normalized.length) {
      setStatusMessage("Tidak ada subtitle untuk diekspor.");
      return;
    }
    const srtContent = buildSrt(normalized);
    const blob = new Blob([srtContent], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "captions.srt";
    anchor.click();
    URL.revokeObjectURL(url);
  }, [getNormalizedSegments]);

  const handleGenerateSubtitles = useCallback(async () => {
    if (!videoFile) {
      setStatusMessage("Unggah video sebelum membuat subtitle.");
      return;
    }
    setStatusMessage("Mengirim audio untuk transkripsi AI...");

    try {
      const formData = new FormData();
      formData.append("file", videoFile);
      formData.append("clipStart", clipStart.toString());
      formData.append("clipEnd", clipEnd.toString());
      formData.append("prompt", transcriptionPrompt);

      const response = await fetch("/api/transcribe", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const payload = await response.json();
        throw new Error(payload?.error ?? "Gagal melakukan transkripsi");
      }

      const payload = (await response.json()) as {
        text: string;
        segments: { start: number; end: number; text: string }[];
      };

      if (!payload.segments?.length) {
        setStatusMessage("Transkripsi selesai tapi tidak ada segmen yang dikembalikan.");
        return;
      }

      const relativeSegments = payload.segments.map((segment) => ({
        id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
        start: clamp(segment.start, 0, clipDuration),
        end: clamp(segment.end, 0, clipDuration),
        text: segment.text.trim(),
      }));

      setSegments(relativeSegments);
      setStatusMessage("Subtitle AI berhasil dibuat. Silakan tinjau sebelum render.");
    } catch (error) {
      console.error(error);
      setStatusMessage(
        error instanceof Error ? error.message : "Transkripsi AI gagal. Pastikan API key tersedia."
      );
    }
  }, [clipDuration, clipEnd, clipStart, transcriptionPrompt, videoFile]);

  const handleSegmentChange = useCallback(
    (id: string, field: keyof SubtitleSegment, value: string) => {
      setSegments((prev) =>
        prev.map((segment) => {
          if (segment.id !== id) {
            return segment;
          }
          if (field === "text") {
            return { ...segment, text: value };
          }
          const numeric = Number(value);
          return { ...segment, [field]: Number.isFinite(numeric) ? numeric : segment[field] } as SubtitleSegment;
        })
      );
    },
    []
  );

  const handleAddSegment = useCallback(() => {
    const last = segments.at(-1);
    const start = last ? clamp(last.end + 0.1, 0, clipDuration) : 0;
    const end = clamp(start + 2, 0, clipDuration || start + 2);
    setSegments((prev) => [...prev, createSegment(start, end, "Subtitle baru")]);
  }, [clipDuration, segments]);

  const handleRemoveSegment = useCallback((id: string) => {
    setSegments((prev) => prev.filter((segment) => segment.id !== id));
  }, []);

  const handleDuplicateSegment = useCallback((id: string) => {
    setSegments((prev) => {
      const index = prev.findIndex((segment) => segment.id === id);
      if (index === -1) {
        return prev;
      }
      const segment = prev[index];
      const duplicate = createSegment(segment.end + 0.2, segment.end + 0.2 + (segment.end - segment.start), segment.text);
      duplicate.start = clamp(duplicate.start, 0, clipDuration);
      duplicate.end = clamp(duplicate.end, duplicate.start + 0.1, clipDuration);
      const copy = [...prev];
      copy.splice(index + 1, 0, duplicate);
      return copy;
    });
  }, [clipDuration]);

  const setClipStartFromVideo = useCallback(() => {
    if (!videoRef.current) {
      return;
    }
    const time = clamp(videoRef.current.currentTime, 0, duration);
    setClipStart((prev) => {
      const next = Math.min(time, clipEnd - 0.1);
      return next < 0 ? prev : next;
    });
  }, [clipEnd, duration]);

  const setClipEndFromVideo = useCallback(() => {
    if (!videoRef.current) {
      return;
    }
    const time = clamp(videoRef.current.currentTime, 0, duration);
    setClipEnd((prev) => {
      const next = Math.max(time, clipStart + 0.1);
      return next > duration ? prev : next;
    });
  }, [clipStart, duration]);

  const createSegmentFromCursor = useCallback(
    (field: "start" | "end", id: string) => {
      if (!videoRef.current) {
        return;
      }
      const current = clamp(videoRef.current.currentTime - clipStart, 0, clipDuration);
      setSegments((prev) =>
        prev.map((segment) =>
          segment.id === id
            ? {
                ...segment,
                [field]: current,
              }
            : segment
        )
      );
    },
    [clipDuration, clipStart]
  );

  const normalizedSegments = useMemo(() => getNormalizedSegments(), [getNormalizedSegments]);

  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <section className={styles.shell}>
          <header className={styles.header}>
            <div>
              <p className={styles.badge}>Agent Vision</p>
              <h1 className={styles.title}>ClipForge AI</h1>
              <p className={styles.subtitle}>
                Potong video, tambahkan caption, dan siapkan subtitle otomatis dalam satu layar.
              </p>
            </div>
            <div className={styles.statusBlock}>
              <p className={styles.statusLabel}>Status</p>
              <p className={styles.statusValue}>{statusMessage}</p>
              {isProcessing && (
                <div className={styles.progressBar}>
                  <div className={styles.progressValue} style={{ width: formatProgress(progress) }} />
                </div>
              )}
            </div>
          </header>

          <div className={styles.layout}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2>1. Video Sumber</h2>
                <p>Unggah video dan tentukan rentang klip.</p>
              </div>

              <label className={styles.dropzone}>
                <input
                  type="file"
                  accept="video/*"
                  className={styles.fileInput}
                  onChange={(event) => handleFileSelect(event.target.files)}
                />
                <div>
                  <p className={styles.dropTitle}>Tarik & Lepas atau Klik untuk pilih</p>
                  <p className={styles.dropHint}>Format MP4 direkomendasikan agar proses lebih cepat.</p>
                </div>
              </label>

              {videoUrl && (
                <div className={styles.videoSurface}>
                  <video
                    ref={videoRef}
                    className={styles.videoPlayer}
                    src={videoUrl}
                    controls
                    onLoadedMetadata={handleVideoLoaded}
                  />
                </div>
              )}

              {duration > 0 && (
                <div className={styles.clipControls}>
                  <div className={styles.sliderRow}>
                    <input
                      type="range"
                      min={0}
                      max={duration}
                      step={0.01}
                      value={clipStart}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        setClipStart(clamp(value, 0, clipEnd - 0.1));
                      }}
                      className={styles.range}
                    />
                    <input
                      type="range"
                      min={0}
                      max={duration}
                      step={0.01}
                      value={clipEnd}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        setClipEnd(clamp(value, clipStart + 0.1, duration));
                      }}
                      className={`${styles.range} ${styles.rangeEnd}`}
                    />
                  </div>

                  <div className={styles.clipMeta}>
                    <div>
                      <span>Mulai</span>
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        value={clipStart.toFixed(2)}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          setClipStart(clamp(value, 0, clipEnd - 0.1));
                        }}
                      />
                      <button type="button" onClick={setClipStartFromVideo}>Gunakan waktu saat ini</button>
                    </div>
                    <div>
                      <span>Selesai</span>
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        value={clipEnd.toFixed(2)}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          setClipEnd(clamp(value, clipStart + 0.1, duration));
                        }}
                      />
                      <button type="button" onClick={setClipEndFromVideo}>Gunakan waktu saat ini</button>
                    </div>
                    <div>
                      <span>Durasi</span>
                      <strong>{clipDuration.toFixed(2)} detik</strong>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2>2. Subtitle & Caption</h2>
                <p>Atur segmen caption, gaya tampilan, atau minta AI membuat otomatis.</p>
              </div>

              <div className={styles.aiBox}>
                <textarea
                  placeholder="Konteks tambahan untuk AI (opsional)"
                  value={transcriptionPrompt}
                  onChange={(event) => setTranscriptionPrompt(event.target.value)}
                />
                <button type="button" onClick={handleGenerateSubtitles} disabled={!videoFile}>
                  {videoFile ? "Generate Caption dengan AI" : "Unggah video terlebih dahulu"}
                </button>
              </div>

              <div className={styles.segmentActions}>
                <h3>Segmen Subtitle ({segments.length})</h3>
                <button type="button" onClick={handleAddSegment} disabled={!clipDuration}>
                  Tambah Segmen
                </button>
              </div>

              <div className={styles.segmentList}>
                {segments.map((segment) => (
                  <div key={segment.id} className={styles.segmentCard}>
                    <div className={styles.segmentTiming}>
                      <label>
                        <span>Mulai</span>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={segment.start.toFixed(2)}
                          onChange={(event) => handleSegmentChange(segment.id, "start", event.target.value)}
                        />
                        <button type="button" onClick={() => createSegmentFromCursor("start", segment.id)}>
                          Ambil dari video
                        </button>
                      </label>
                      <label>
                        <span>Selesai</span>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={segment.end.toFixed(2)}
                          onChange={(event) => handleSegmentChange(segment.id, "end", event.target.value)}
                        />
                        <button type="button" onClick={() => createSegmentFromCursor("end", segment.id)}>
                          Ambil dari video
                        </button>
                      </label>
                    </div>

                    <textarea
                      className={styles.segmentText}
                      value={segment.text}
                      onChange={(event) => handleSegmentChange(segment.id, "text", event.target.value)}
                    />

                    <div className={styles.segmentFooter}>
                      <button type="button" onClick={() => handleDuplicateSegment(segment.id)}>
                        Duplikat
                      </button>
                      <button type="button" onClick={() => handleRemoveSegment(segment.id)}>
                        Hapus
                      </button>
                    </div>
                  </div>
                ))}
                {!segments.length && <p className={styles.emptySegments}>Belum ada segmen. Tambahkan atau gunakan AI.</p>}
              </div>

              <div className={styles.styleGrid}>
                <label>
                  <span>Font Size</span>
                  <input
                    type="number"
                    min={12}
                    max={96}
                    value={captionStyle.fontSize}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, fontSize: Number(event.target.value) }))
                    }
                  />
                </label>
                <label>
                  <span>Posisi</span>
                  <select
                    value={captionStyle.alignment}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, alignment: event.target.value as CaptionStyle["alignment"] }))
                    }
                  >
                    <option value="top">Atas</option>
                    <option value="middle">Tengah</option>
                    <option value="bottom">Bawah</option>
                  </select>
                </label>
                <label>
                  <span>Warna Teks</span>
                  <input
                    type="color"
                    value={captionStyle.primaryColor}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, primaryColor: event.target.value }))
                    }
                  />
                </label>
                <label>
                  <span>Opacity Teks</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={captionStyle.primaryOpacity}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, primaryOpacity: Number(event.target.value) }))
                    }
                  />
                </label>
                <label>
                  <span>Warna Outline</span>
                  <input
                    type="color"
                    value={captionStyle.outlineColor}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, outlineColor: event.target.value }))
                    }
                  />
                </label>
                <label>
                  <span>Opacity Outline</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={captionStyle.outlineOpacity}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, outlineOpacity: Number(event.target.value) }))
                    }
                  />
                </label>
                <label>
                  <span>Warna Background</span>
                  <input
                    type="color"
                    value={captionStyle.backgroundColor}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, backgroundColor: event.target.value }))
                    }
                  />
                </label>
                <label>
                  <span>Opacity Background</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={captionStyle.backgroundOpacity}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, backgroundOpacity: Number(event.target.value) }))
                    }
                  />
                </label>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={captionStyle.bold}
                    onChange={(event) =>
                      setCaptionStyle((prev) => ({ ...prev, bold: event.target.checked }))
                    }
                  />
                  <span>Tebalkan teks</span>
                </label>
              </div>
            </section>
          </div>

          <section className={styles.footerPanel}>
            <div className={styles.footerActions}>
              <button type="button" onClick={handleGenerateClip} disabled={isProcessing || !videoFile}>
                {isProcessing ? "Memproses..." : "Render Klip"}
              </button>
              <button type="button" onClick={handleDownloadSrt} disabled={!normalizedSegments.length}>
                Unduh SRT
              </button>
            </div>

            {resultUrl && (
              <div className={styles.resultBox}>
                <video src={resultUrl} controls className={styles.videoPlayer} />
                <a href={resultUrl} download="clipforge-result.mp4" className={styles.downloadLink}>
                  Simpan video hasil render
                </a>
              </div>
            )}

            {!!logs.length && (
              <details className={styles.logPanel}>
                <summary>Log Proses (FFmpeg)</summary>
                <pre>{logs.join("\n")}</pre>
              </details>
            )}
          </section>
        </section>
      </main>
    </div>
  );
}
