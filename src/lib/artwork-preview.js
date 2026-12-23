/**
 * Pure state helpers for `UploadArtworkPanel` preview lifecycle.
 *
 * Isolates request sequencing, stale-error suppression, retry transitions,
 * PDF fallback handling, and duplicate-request prevention so both React UI
 * and automated Node tests exercise the exact same rules.
 */

export function createInitialPreviewState(uploadedFile = {}) {
  const hasSignedUrl = Boolean(uploadedFile?.signedUrl);
  const hasStreamUrl = Boolean(uploadedFile?.storagePath || uploadedFile?.streamUrl);

  return {
    sourceKind: hasSignedUrl ? "signed" : hasStreamUrl ? "stream" : "none",
    previewSrc: hasSignedUrl ? uploadedFile.signedUrl : "",
    openFileHref: uploadedFile?.signedUrl || uploadedFile?.streamUrl || "",
    status: hasSignedUrl || hasStreamUrl ? "loading" : "error",
    error: hasSignedUrl || hasStreamUrl ? "" : "Missing artwork storage reference.",
    attemptId: 1,
    needsStreamFetch: !hasSignedUrl && hasStreamUrl,
  };
}

/**
 * Transitions preview state on `<img onError>` / `<iframe onError>` using
 * `eventAttemptId` so stale async errors from superseded attempts are ignored.
 */
export function reducePreviewMediaError(
  state,
  { eventAttemptId, hasStreamUrl, isPdf = false }
) {
  if (eventAttemptId !== state.attemptId) {
    return { nextState: state, shouldFetchStream: false };
  }

  // Only fall back once from an initial external signed URL to authenticated stream
  if (state.sourceKind === "signed" && hasStreamUrl) {
    const nextAttemptId = state.attemptId + 1;
    return {
      nextState: {
        ...state,
        sourceKind: "stream",
        previewSrc: "",
        status: "loading",
        error: "",
        attemptId: nextAttemptId,
        needsStreamFetch: true,
      },
      shouldFetchStream: true,
    };
  }

  return {
    nextState: {
      ...state,
      status: "error",
      error: isPdf
        ? "Unable to render PDF preview in browser."
        : state.error || "Browser could not decode the image preview.",
      needsStreamFetch: false,
    },
    shouldFetchStream: false,
  };
}

/**
 * Transitions state when the user explicitly clicks "Retry Preview" or
 * switches a PDF preview to the authenticated stream fallback.
 */
export function reducePreviewRetry(state, { hasStreamUrl }) {
  const nextAttemptId = state.attemptId + 1;
  if (!hasStreamUrl) {
    return {
      nextState: {
        ...state,
        previewSrc: "",
        status: "error",
        error: "Missing private artwork stream URL.",
        attemptId: nextAttemptId,
        needsStreamFetch: false,
      },
      shouldFetchStream: false,
    };
  }

  return {
    nextState: {
      ...state,
      sourceKind: "stream",
      previewSrc: "",
      status: "loading",
      error: "",
      attemptId: nextAttemptId,
      needsStreamFetch: true,
    },
    shouldFetchStream: true,
  };
}

/**
 * Applies stream fetch completion ONLY if `responseAttemptId` matches the
 * currently active request attempt.
 */
export function reducePreviewStreamResult(
  state,
  { responseAttemptId, ok, blobUrl = "", streamUrl = "", error = "", isPdf = false }
) {
  if (responseAttemptId !== state.attemptId) {
    return { accepted: false, nextState: state };
  }

  if (!ok || !blobUrl) {
    return {
      accepted: true,
      nextState: {
        ...state,
        sourceKind: "stream",
        previewSrc: "",
        status: "error",
        error: error || "Artwork preview stream failed.",
        needsStreamFetch: false,
      },
    };
  }

  return {
    accepted: true,
    nextState: {
      ...state,
      sourceKind: "stream",
      previewSrc: blobUrl,
      openFileHref: streamUrl || state.openFileHref,
      status: isPdf ? "loaded" : "loading",
      error: "",
      needsStreamFetch: false,
    },
  };
}
