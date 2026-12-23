"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import {
  createInitialPreviewState,
  reducePreviewMediaError,
  reducePreviewRetry,
  reducePreviewStreamResult,
} from "@/lib/artwork-preview";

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
 * Uses an explicit request-ID state machine (`src/lib/artwork-preview.js`) to
 * prevent stale async errors/responses, duplicate stream fetches, or revoked
 * object URLs while supporting PNG, JPEG, safe SVG, and PDF fallback/retry.
 */
function UploadedFilePreview({ uploadedFile, onClear }) {
  const isPdf = uploadedFile.mimeType === "application/pdf";
  const isSvg = uploadedFile.mimeType === "image/svg+xml";
  const isImage =
    uploadedFile.mimeType === "image/png" ||
    uploadedFile.mimeType === "image/jpeg" ||
    isSvg;

  const streamUrl = uploadedFile.storagePath
    ? uploadedFile.streamUrl || getStreamFallbackUrl(uploadedFile.storagePath)
    : "";

  const [previewState, setPreviewState] = useState(() =>
    createInitialPreviewState({ ...uploadedFile, streamUrl })
  );
  const [showInlinePdf, setShowInlinePdf] = useState(true);

  const stateRef = useRef(previewState);
  const activeAttemptIdRef = useRef(previewState.attemptId);
  const activeBlobUrlRef = useRef(null);
  const abortControllerRef = useRef(null);
  const inFlightAttemptRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    stateRef.current = previewState;
  }, [previewState]);

  const scheduleRevoke = useCallback((url) => {
    if (!url) return;
    // Defer revocation one tick so an unmounting/replacing <img> finishes detaching cleanly
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked URL
      }
    }, 0);
  }, []);

  const fetchAuthenticatedStream = useCallback(
    async (attemptId) => {
      if (!streamUrl) return;
      if (inFlightAttemptRef.current === attemptId) return;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightAttemptRef.current = attemptId;

      try {
        const res = await fetch(streamUrl, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });

        const contentType = (res.headers.get("content-type") || "").toLowerCase();

        if (!res.ok || contentType.includes("application/json")) {
          let detail = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error) detail = `${detail}: ${errJson.error}`;
          } catch {
            // Keep HTTP status detail
          }
          if (!mountedRef.current || activeAttemptIdRef.current !== attemptId) return;

          setPreviewState((prev) =>
            reducePreviewStreamResult(prev, {
              responseAttemptId: attemptId,
              ok: false,
              error: detail,
              isPdf,
            }).nextState
          );
          return;
        }

        const blob = await res.blob();
        if (!mountedRef.current || activeAttemptIdRef.current !== attemptId) return;

        if (!blob || blob.size <= 0) {
          setPreviewState((prev) =>
            reducePreviewStreamResult(prev, {
              responseAttemptId: attemptId,
              ok: false,
              error: "Received empty artwork stream.",
              isPdf,
            }).nextState
          );
          return;
        }

        const safeBlob =
          blob.type === uploadedFile.mimeType
            ? blob
            : new Blob([blob], { type: uploadedFile.mimeType });

        const nextBlobUrl = URL.createObjectURL(safeBlob);
        if (!mountedRef.current || activeAttemptIdRef.current !== attemptId) {
          scheduleRevoke(nextBlobUrl);
          return;
        }

        const prevBlobUrl = activeBlobUrlRef.current;
        activeBlobUrlRef.current = nextBlobUrl;

        setPreviewState((prev) => {
          const applied = reducePreviewStreamResult(prev, {
            responseAttemptId: attemptId,
            ok: true,
            blobUrl: nextBlobUrl,
            streamUrl,
            isPdf,
          });
          if (!applied.accepted) {
            scheduleRevoke(nextBlobUrl);
          }
          return applied.nextState;
        });

        if (prevBlobUrl && prevBlobUrl !== nextBlobUrl) {
          scheduleRevoke(prevBlobUrl);
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          err?.name === "AbortError" ||
          activeAttemptIdRef.current !== attemptId
        ) {
          return;
        }
        setPreviewState((prev) =>
          reducePreviewStreamResult(prev, {
            responseAttemptId: attemptId,
            ok: false,
            error: "Unable to reach authenticated artwork preview endpoint.",
            isPdf,
          }).nextState
        );
      } finally {
        if (inFlightAttemptRef.current === attemptId) {
          inFlightAttemptRef.current = 0;
        }
      }
    },
    [streamUrl, uploadedFile.mimeType, isPdf, scheduleRevoke]
  );

  useEffect(() => {
    mountedRef.current = true;
    if (stateRef.current.needsStreamFetch && streamUrl) {
      void fetchAuthenticatedStream(stateRef.current.attemptId);
    }
    return () => {
      mountedRef.current = false;
      inFlightAttemptRef.current = 0;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (activeBlobUrlRef.current) {
        scheduleRevoke(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, [fetchAuthenticatedStream, streamUrl, scheduleRevoke]);

  function handleMediaLoad(eventAttemptId) {
    if (eventAttemptId !== activeAttemptIdRef.current) return;
    setPreviewState((prev) =>
      prev.attemptId === eventAttemptId ? { ...prev, status: "loaded", error: "" } : prev
    );
  }

  function handleMediaError(eventAttemptId) {
    if (eventAttemptId !== activeAttemptIdRef.current) return;
    const { nextState, shouldFetchStream } = reducePreviewMediaError(stateRef.current, {
      eventAttemptId,
      hasStreamUrl: Boolean(streamUrl),
      isPdf,
    });
    if (nextState === stateRef.current) return;

    activeAttemptIdRef.current = nextState.attemptId;
    stateRef.current = nextState;
    setPreviewState(nextState);
    if (shouldFetchStream) {
      void fetchAuthenticatedStream(nextState.attemptId);
    }
  }

  function handleRetryPreview() {
    inFlightAttemptRef.current = 0;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const prevBlobUrl = activeBlobUrlRef.current;
    activeBlobUrlRef.current = null;

    const { nextState, shouldFetchStream } = reducePreviewRetry(stateRef.current, {
      hasStreamUrl: Boolean(streamUrl),
    });
    activeAttemptIdRef.current = nextState.attemptId;
    stateRef.current = nextState;
    setPreviewState(nextState);

    if (prevBlobUrl) {
      scheduleRevoke(prevBlobUrl);
    }
    if (shouldFetchStream) {
      void fetchAuthenticatedStream(nextState.attemptId);
    }
  }

  const sizeText = formatFileSize(uploadedFile.sizeBytes);
  const { previewSrc, openFileHref, status: imageStatus, error: previewError, attemptId } =
    previewState;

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
          {openFileHref && (
            <a
              href={openFileHref}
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
                {previewError && (
                  <p className="mt-1 font-mono text-[11px] text-red-700">{previewError}</p>
                )}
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
              // Keep image mounted with opacity-0 while loading so browsers decode immediately
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`${attemptId}-${previewSrc}`}
                src={previewSrc}
                alt={`Preview of ${uploadedFile.originalName || "uploaded artwork"}`}
                onLoad={() => handleMediaLoad(attemptId)}
                onError={() => handleMediaError(attemptId)}
                className={`mx-auto max-h-80 w-auto object-contain transition-opacity ${
                  imageStatus === "loading" ? "pointer-events-none h-0 opacity-0" : "opacity-100"
                }`}
              />
            )
          )}
        </div>
      )}

      {/* PDF Preview Card + Inline Viewer with Stream Fallback & Retry */}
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
            <div className="flex items-center gap-3">
              {streamUrl && previewState.sourceKind !== "stream" && (
                <button
                  type="button"
                  onClick={handleRetryPreview}
                  className="font-mono text-[11px] font-semibold text-accent underline underline-offset-4 hover:text-accent-hover"
                >
                  Load Stream Fallback
                </button>
              )}
              {(previewSrc || openFileHref) && (
                <button
                  type="button"
                  onClick={() => setShowInlinePdf((prev) => !prev)}
                  className="font-mono text-[11px] font-semibold text-navy underline underline-offset-4 hover:text-accent"
                >
                  {showInlinePdf ? "Hide Inline PDF" : "Show Inline PDF"}
                </button>
              )}
            </div>
          </div>

          {showInlinePdf && (
            <div className="overflow-hidden rounded-md border border-cream-dark bg-white">
              {imageStatus === "loading" && (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>Loading private PDF preview...</span>
                </div>
              )}

              {imageStatus === "error" ? (
                <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-7 w-7 text-red-600" />
                  <div>
                    <p className="text-sm font-medium text-navy">
                      Unable to display inline PDF preview
                    </p>
                    {previewError && (
                      <p className="mt-1 font-mono text-[11px] text-red-700">{previewError}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleRetryPreview}
                      className="inline-flex items-center gap-1.5 rounded-md bg-navy px-3.5 py-1.5 text-xs font-semibold text-cream hover:bg-navy-soft"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry Preview
                    </button>
                    {openFileHref && (
                      <a
                        href={openFileHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-navy/25 bg-paper px-3 py-1.5 font-mono text-xs text-navy hover:border-navy"
                      >
                        Open PDF in New Tab
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                previewSrc && (
                  <iframe
                    key={`${attemptId}-${previewSrc}`}
                    src={previewSrc}
                    onLoad={() => handleMediaLoad(attemptId)}
                    onError={() => handleMediaError(attemptId)}
                    title={`PDF preview for ${uploadedFile.originalName || "uploaded artwork"}`}
                    className="h-80 w-full bg-white"
                  />
                )
              )}
            </div>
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
