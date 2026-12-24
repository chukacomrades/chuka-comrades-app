import React, { useEffect, useRef, useState } from "react";

export type StudyLabsCameraProps = {
  count?: number;
  max?: number;
  onCapture: (file: File) => void;
  onClose: () => void;
};

export default function StudyLabsCamera({
  count = 0,
  max = 5,
  onCapture,
  onClose,
}: StudyLabsCameraProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraError, setCameraError] = useState("");
  const [starting, setStarting] = useState(true);
  const [busy, setBusy] = useState(false);
  const remaining = Math.max(0, max - count);

  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Live camera is not supported in this browser. Use the upload button instead.");
        setStarting(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraError("");
      } catch (error: any) {
        setCameraError(
          error?.name === "NotAllowedError"
            ? "Camera permission was denied. Allow camera access or use the upload button."
            : "Could not start the camera. You can still choose an image from your device."
        );
      } finally {
        if (!cancelled) setStarting(false);
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, []);

  function addFile(file: File | undefined) {
    if (!file || remaining <= 0) return;
    if (!file.type.startsWith("image/")) {
      setCameraError("Please choose an image file.");
      return;
    }
    onCapture(file);
    setCameraError("");
  }

  async function captureFrame() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || remaining <= 0) return;
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare the captured image.");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(value => value ? resolve(value) : reject(new Error("Image capture failed.")), "image/jpeg", 0.92);
      });
      const file = new File([blob], `study-labs-capture-${Date.now()}.jpg`, { type: "image/jpeg" });
      onCapture(file);
      setCameraError("");
    } catch (error: any) {
      setCameraError(error?.message ?? "Could not capture the image.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={overlayStyle} role="dialog" aria-modal="true" aria-label="Capture study material">
      <section style={panelStyle}>
        <header style={headerStyle}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, color: "#172033" }}>Capture study material</h2>
            <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: 13 }}>
              {count} of {max} files selected · {remaining} remaining
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close camera" style={closeStyle}>✕</button>
        </header>

        <div style={previewWrapStyle}>
          <video ref={videoRef} autoPlay muted playsInline style={videoStyle} />
          {starting && <div style={overlayMessageStyle}>Starting camera…</div>}
          {!starting && cameraError && <div style={overlayMessageStyle}>{cameraError}</div>}
          {!starting && !cameraError && !streamRef.current && (
            <div style={overlayMessageStyle}>Camera unavailable. Choose an image below.</div>
          )}
        </div>

        {cameraError && <p role="status" style={{ color: "#b45309", fontSize: 13, margin: "10px 0 0" }}>{cameraError}</p>}

        <div style={actionsStyle}>
          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={remaining <= 0} style={secondaryButtonStyle}>
            Choose image
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={event => {
              addFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
          <button type="button" onClick={() => void captureFrame()} disabled={starting || busy || remaining <= 0 || !streamRef.current} style={captureButtonStyle}>
            {busy ? "Capturing…" : "Capture photo"}
          </button>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Done</button>
        </div>
        {remaining <= 0 && <p style={{ color: "#b91c1c", fontSize: 13, margin: "10px 0 0" }}>You have reached the maximum number of files.</p>}
      </section>
    </div>
  );
}

const overlayStyle: React.CSSProperties = {
  position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center",
  padding: 16, background: "rgba(15,23,42,.68)",
};
const panelStyle: React.CSSProperties = {
  width: "min(100%, 720px)", maxHeight: "95vh", overflow: "auto", background: "#fff",
  borderRadius: 16, padding: 18, boxShadow: "0 20px 60px rgba(0,0,0,.25)",
};
const headerStyle: React.CSSProperties = {
  display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 14,
};
const closeStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1", borderRadius: 8, width: 36, height: 36,
  background: "#fff", color: "#334155", cursor: "pointer", fontSize: 18,
};
const previewWrapStyle: React.CSSProperties = {
  position: "relative", overflow: "hidden", display: "grid", placeItems: "center",
  minHeight: 260, background: "#0f172a", borderRadius: 12,
};
const videoStyle: React.CSSProperties = {
  display: "block", width: "100%", maxHeight: "62vh", objectFit: "contain", background: "#0f172a",
};
const overlayMessageStyle: React.CSSProperties = {
  position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 24,
  color: "#fff", textAlign: "center", background: "rgba(15,23,42,.72)", fontSize: 14,
};
const actionsStyle: React.CSSProperties = {
  display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: 14,
};
const secondaryButtonStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1", borderRadius: 9, padding: "10px 14px",
  background: "#fff", color: "#334155", fontWeight: 600, cursor: "pointer",
};
const captureButtonStyle: React.CSSProperties = {
  border: 0, borderRadius: 9, padding: "10px 16px", background: "#2563eb",
  color: "#fff", fontWeight: 700, cursor: "pointer",
};
