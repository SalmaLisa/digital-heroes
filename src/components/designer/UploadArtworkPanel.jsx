"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileText,
  ImageOff,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { MAX_ARTWORK_UPLOAD_BYTES } from "@/lib/artwork";

const ACCEPTED_EXTENSIONS = ".png,.jpg,.jpeg,.svg,.pdf,.ai";

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStreamFallbackUrl(storagePath) {
  return `/api/artwork/signed-url?path=${encodeURIComponent(storagePath)}&mode=stream`;
}

/**
 * Isolated preview sub-component keyed by `uploadedFile.storagePath`.
 * Handles signed URL resolution, loading indicator, broken-image fallback to
 * the authenticated RLS stream, safe SVG rendering, PDF preview, and retry.
 */
function UploadedFilePreview({ uploadedFile, onClear }) {
  const isPdf = uploadedFile.mimeType === "application/pdf";
  const isSvg = uploadedFile.mimeType === "image/svg+xml";
  const isImage =
    uploadedFile.mimeType === "image/png" ||
    uploadedFile.mimeType === "image/jpeg" ||
    isSvg;

  const fallbackStreamUrl = uploadedFile.storagePath
    ? uploadedFile.streamUrl || getStreamFallbackUrl(uploadedFile.storagePath)
    : "";

  const [previewSrc, setPreviewSrc] = useState(
    () => uploadedFile.signedUrl || fallbackStreamUrl
  );
  const [usedFallback, setUsedFallback] = useState(() => !uploadedFile.signedUrl);
  const [imageStatus, setImageStatus] = useState(() =>
    isPdf ? "loaded" : uploadedFile.signedUrl || fallbackStreamUrl ? "loading" : "error"
  );
  const [retryCount, setRetryCount] = useState(0);
  const [showInlinePdf, setShowInlinePdf] = useState(true);

  // If no signedUrl was passed initially (e.g. old design or failed signing),
  // request a fresh signed URL from `/api/artwork/signed-url` on mount/retry.
  useEffect(() => {
    if (uploadedFile.signedUrl && retryCount === 0) return undefined;
    if (!uploadedFile.storagePath) return undefined;

    let active = true;

    async function fetchSignedUrl() {
      try {
        const res = await fetch(
          `/api/artwork/signed-url?path=${encodeURIComponent(uploadedFile.storagePath)}`
        );
        const data = await res.json();
        if (!active) return;

        if (res.ok && data.ok && data.signedUrl) {
          setPreviewSrc(data.signedUrl);
          setUsedFallback(false);
          if (!isPdf) setImageStatus("loading");
        } else if (fallbackStreamUrl) {
          setPreviewSrc(fallbackStreamUrl);
          setUsedFallback(true);
          if (!isPdf) setImageStatus("loading");
        } else {
          setImageStatus("error");
        }
      } catch {
        if (!active) return;
        if (fallbackStreamUrl) {
          setPreviewSrc(fallbackStreamUrl);
          setUsedFallback(true);
          if (!isPdf) setImageStatus("loading");
        } else {
          setImageStatus("error");
        }
      }
    }

    void fetchSignedUrl();
    return () => {
      active = false;
    };
  }, [uploadedFile.storagePath, uploadedFile.signedUrl, fallbackStreamUrl, isPdf, retryCount]);

  function handleImageError() {
    // First fallback: switch from external signed URL to authenticated same-origin stream
    if (!usedFallback && fallbackStreamUrl && previewSrc !== fallbackStreamUrl) {
      setUsedFallback(true);
      setPreviewSrc(fallbackStreamUrl);
      setImageStatus("loading");
      return;
    }
    setImageStatus("error");
  }

  function handleRetryPreview() {
    setUsedFallback(false);
    if (!isPdf) setImageStatus("loading");
    setRetryCount((c) => c + 1);
  }

  const sizeText = formatFileSize(uploadedFile.sizeBytes);

  return (
    <div className="rounded-lg border border-sage/40 bg-sage-soft/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-sage" />
          <div>
            <p className="text-sm font-semibold text-navy">
              {uploadedFile.originalName || "Uploaded artwork"}
            </p>
            <p className="font-mono text-[11px] text-muted">
              {uploadedFile.mimeType}
              {sizeText ? ` · ${sizeText}` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {previewSrc && (
            <a
              href={previewSrc}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-navy/20 bg-paper px-3 py-1.5 font-mono text-xs text-navy hover:border-navy/40"
            >
              {isPdf ? "Open PDF Preview" : "Open File"}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded border border-red-200 bg-paper px-3 py-1.5 font-mono text-xs text-red-700 hover:bg-red-50"
          >
            <Trash2 className="h-3 w-3" />
            Remove
          </button>
        </div>
      </div>

      {/* PNG, JPEG, and Safe SVG Thumbnail Preview */}
      {isImage && (
        <div className="mt-4 overflow-hidden rounded-md border border-cream-dark bg-white p-4">
          {isSvg && (
            <div className="mb-3 flex items-center justify-center gap-1.5 font-mono text-[11px] text-forest">
              <ShieldCheck className="h-3.5 w-3.5 text-sage" />
              <span>Safe SVG preview rendered inside sandboxed &lt;img&gt; (scripts disabled)</span>
            </div>
          )}

          {imageStatus === "loading" && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>Loading private artwork preview...</span>
            </div>
          )}

          {imageStatus === "error" ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
              <ImageOff className="h-8 w-8 text-muted" />
              <div>
                <p className="text-sm font-medium text-navy">
                  Unable to load artwork preview
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  The file is safely stored in your private bucket, but the preview could not be
                  rendered.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRetryPreview}
                className="inline-flex items-center gap-1.5 rounded-md bg-navy px-3.5 py-1.5 text-xs font-semibold text-cream hover:bg-navy-soft"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Preview
              </button>
            </div>
          ) : (
            previewSrc && (
              // Both PNG/JPEG and SVG use <img> (HTML <img> never executes embedded SVG scripts)
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`${previewSrc}-${retryCount}`}
                src={previewSrc}
                alt={`Preview of ${uploadedFile.originalName || "uploaded artwork"}`}
                onLoad={() => setImageStatus("loaded")}
                onError={handleImageError}
                className={`mx-auto max-h-80 w-auto object-contain ${
                  imageStatus === "loading" ? "hidden" : "block"
                }`}
              />
            )
          )}
        </div>
      )}

      {/* PDF Preview Card + Inline Viewer */}
      {isPdf && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-cream-dark bg-paper p-3.5 text-xs text-muted">
            <div className="flex items-center gap-2.5">
              <FileText className="h-5 w-5 shrink-0 text-accent" />
              <span>
                PDF uploaded securely to private storage. Remember to click{" "}
                <strong className="text-navy">Save Design</strong> to attach this file to your
                account.
              </span>
            </div>
            {previewSrc && (
              <button
                type="button"
                onClick={() => setShowInlinePdf((prev) => !prev)}
                className="font-mono text-[11px] font-semibold text-navy underline underline-offset-4 hover:text-accent"
              >
                {showInlinePdf ? "Hide Inline PDF" : "Show Inline PDF"}
              </button>
            )}
          </div>

          {showInlinePdf && previewSrc && (
            <iframe
              src={previewSrc}
              title={`PDF preview for ${uploadedFile.originalName || "uploaded artwork"}`}
              className="h-80 w-full rounded-md border border-cream-dark bg-white"
            />
          )}
        </div>
      )}
    </div>
  );
}

export default function UploadArtworkPanel({
  isAuthenticated,
  loginUrl,
  uploadedFile,
  onUploaded,
  onClear,
  geometry,
}) {
  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [lastSelectedFile, setLastSelectedFile] = useState(null);

  async function performUpload(file) {
    if (!file) return;
    setErrorMessage("");

    const lower = (file.name || "").toLowerCase();
    if (lower.endsWith(".ai")) {
      setErrorMessage(
        "Adobe Illustrator (.AI) files cannot be processed directly in the browser. Please export your artwork as a print-ready PDF, SVG, or 300 DPI PNG."
      );
      return;
    }

    if (file.size <= 0) {
      setErrorMessage("Selected file is empty.");
      return;
    }

    if (file.size > MAX_ARTWORK_UPLOAD_BYTES) {
      setErrorMessage("File exceeds the 25 MB upload limit.");
      return;
    }

    setLastSelectedFile(file);
    setIsUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/artwork/upload", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();

      if (!response.ok || !data.ok) {
        setErrorMessage(data.error || "Upload failed. Please check the file and try again.");
        setIsUploading(false);
        return;
      }

      onUploaded({
        storagePath: data.file.storagePath,
        mimeType: data.file.mimeType,
        extension: data.file.extension,
        sizeBytes: data.file.sizeBytes,
        signedUrl: data.file.signedUrl,
        streamUrl: data.file.streamUrl,
        originalName: file.name,
      });
    } catch {
      setErrorMessage("Network error while uploading artwork. You can retry below.");
    } finally {
      setIsUploading(false);
    }
  }

  function handleFileChange(event) {
    const file = event.target.files?.[0];
    if (file) {
      void performUpload(file);
    }
    event.target.value = "";
  }

  if (!isAuthenticated) {
    return (
      <div className="rounded-xl border border-cream-dark bg-paper p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-navy/5 text-navy">
          <Lock className="h-5 w-5 text-accent" />
        </div>
        <h2 className="font-heading mt-4 text-xl font-bold text-navy">
          Sign in required for private artwork uploads
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Uploaded files are stored in a private, customer-isolated Supabase Storage bucket.
          Sign in to your customer account to upload finished PDF, SVG, PNG, or JPEG artwork.
        </p>
        <div className="mt-6">
          <Link
            href={loginUrl}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
          >
            Sign In to Upload Artwork
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 rounded-xl border border-cream-dark bg-paper p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cream-dark pb-4">
        <div>
          <h2 className="font-heading text-lg font-bold text-navy">
            Upload Finished Print Artwork
          </h2>
          <p className="mt-1 text-xs text-muted">
            Supported formats: <strong>PDF, SVG, PNG, JPEG</strong> (max 25 MB). Expected target
            size: <span className="font-mono">{geometry.widthMm} × {geometry.heightMm} mm</span>{" "}
            (+{geometry.bleedMm}mm bleed).
          </p>
        </div>
        <span className="rounded bg-sage-soft px-2.5 py-1 font-mono text-[11px] font-medium text-forest">
          Private Bucket · Signed URLs
        </span>
      </div>

      {/* Adobe Illustrator guidance note */}
      <div className="rounded-lg border border-cream-dark bg-cream/60 px-4 py-3 text-xs text-muted">
        <strong className="text-navy">Using Adobe Illustrator (.AI)?</strong> Direct browser/Node
        parsing of proprietary <code>.AI</code> files is unsupported. Save a copy as{" "}
        <strong>PDF (Press Quality)</strong>, <strong>SVG</strong>, or{" "}
        <strong>{geometry.dpi} DPI PNG</strong> with {geometry.bleedMm}mm bleed before uploading.
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-3.5 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMessage}</span>
          </div>
          {lastSelectedFile && !isUploading && (
            <button
              type="button"
              onClick={() => performUpload(lastSelectedFile)}
              className="inline-flex items-center gap-1.5 rounded bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Upload Drop/Select Trigger */}
      <div className="rounded-lg border-2 border-dashed border-cream-dark bg-cream/40 p-8 text-center">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS}
          onChange={handleFileChange}
          className="hidden"
          id="finished-artwork-upload"
        />

        {isUploading ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
            <p className="text-sm font-medium text-navy">
              Validating file signature &amp; uploading privately...
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-navy text-cream">
              <Upload className="h-5 w-5 text-accent" />
            </div>
            <div>
              <p className="text-sm font-semibold text-navy">
                {uploadedFile ? "Replace uploaded artwork file" : "Select your finished artwork file"}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">
                PDF, SVG, PNG or JPEG · Server magic-byte verified
              </p>
            </div>
            <label
              htmlFor="finished-artwork-upload"
              className="cursor-pointer rounded-md bg-navy px-4 py-2 text-xs font-semibold text-cream transition-colors hover:bg-navy-soft"
            >
              {uploadedFile ? "Choose Replacement File" : "Choose Artwork File"}
            </label>
          </div>
        )}
      </div>

      {/* Uploaded File Preview */}
      {uploadedFile && (
        <UploadedFilePreview
          key={uploadedFile.storagePath || uploadedFile.originalName}
          uploadedFile={uploadedFile}
          onClear={onClear}
        />
      )}
    </div>
  );
}
