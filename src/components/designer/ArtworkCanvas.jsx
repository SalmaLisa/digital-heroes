"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as fabric from "fabric";
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Circle as CircleIcon,
  Copy,
  Download,
  ImagePlus,
  Loader2,
  Maximize,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MAX_ARTWORK_UPLOAD_BYTES, validateCanvasData } from "@/lib/artwork";

const FONT_FAMILIES = [
  { label: "Space Grotesk", value: "Space Grotesk, Arial, sans-serif" },
  { label: "Inter", value: "Inter, Arial, sans-serif" },
  { label: "JetBrains Mono", value: "JetBrains Mono, monospace" },
  { label: "Georgia Serif", value: "Georgia, serif" },
];

const COLOR_SWATCHES = ["#0D0E1B", "#F4F0E8", "#5F8D6A", "#203230", "#C87A3B", "#DC2626"];

/**
 * Keeps any Fabric object within the outer print+bleed canvas `[0..W, 0..H]`
 * by shifting it back inside if dragged or scaled past an edge.
 */
function clampObjectToCanvas(obj, canvasWidth, canvasHeight) {
  if (!obj) return;
  obj.setCoords();
  const rect = obj.getBoundingRect();

  let dx = 0;
  let dy = 0;

  if (rect.left < 0) dx = -rect.left;
  else if (rect.left + rect.width > canvasWidth) dx = canvasWidth - (rect.left + rect.width);

  if (rect.top < 0) dy = -rect.top;
  else if (rect.top + rect.height > canvasHeight) dy = canvasHeight - (rect.top + rect.height);

  if (dx !== 0 || dy !== 0) {
    obj.set({
      left: (obj.left || 0) + dx,
      top: (obj.top || 0) + dy,
    });
    obj.setCoords();
  }
}

/**
 * Inspects all objects currently on the Fabric canvas and flags any that cross
 * outside the inner safe print zone (`safeBox`) or bleed canvas edge.
 */
function inspectSafeZoneWarnings(canvas, geometry) {
  const warnings = [];
  const objs = canvas.getObjects();
  const tol = 1.5;

  objs.forEach((obj, idx) => {
    obj.setCoords();
    const r = obj.getBoundingRect();
    const label = obj.type === "i-text" || obj.type === "textbox" ? "Text" : obj.type || "Object";

    if (
      r.left < geometry.safeBox.left - tol ||
      r.top < geometry.safeBox.top - tol ||
      r.left + r.width > geometry.safeBox.right + tol ||
      r.top + r.height > geometry.safeBox.bottom + tol
    ) {
      warnings.push(`#${idx + 1} (${label}) crosses outside the safe print zone.`);
    }
  });

  return warnings;
}

export default function ArtworkCanvas({
  geometry,
  product,
  initialCanvasData,
  isAuthenticated,
  onCanvasReady,
  onCanvasDirty,
}) {
  const stageRef = useRef(null);
  const canvasElRef = useRef(null);
  const fabricRef = useRef(null);
  const imageInputRef = useRef(null);

  const historyRef = useRef([]);
  const historyIdxRef = useRef(-1);
  const isRestoringHistoryRef = useRef(false);

  const [zoom, setZoom] = useState(1);
  const [selectedProps, setSelectedProps] = useState(null);
  const [safeWarnings, setSafeWarnings] = useState([]);
  const [objectCount, setObjectCount] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isPlacingImage, setIsPlacingImage] = useState(false);
  const [editorMessage, setEditorMessage] = useState("");
  const [lockAspect, setLockAspect] = useState(true);

  const computeFitZoom = useCallback(() => {
    const containerWidth = stageRef.current?.clientWidth
      ? stageRef.current.clientWidth - 48
      : 640;
    const maxStageHeight = 460;
    const fitW = containerWidth / geometry.canvasWidthPx;
    const fitH = maxStageHeight / geometry.canvasHeightPx;
    const next = Math.min(fitW, fitH, 1.5);
    return Number(Math.max(0.25, Math.min(2, next)).toFixed(2));
  }, [geometry.canvasWidthPx, geometry.canvasHeightPx]);

  const syncSelectionState = useCallback((canvas) => {
    const active = canvas.getActiveObject();
    if (!active) {
      setSelectedProps(null);
      return;
    }

    const isText = active.type === "i-text" || active.type === "textbox" || active.type === "text";
    setSelectedProps({
      type: active.type,
      isText,
      text: isText ? active.text || "" : "",
      fontFamily: isText ? active.fontFamily || FONT_FAMILIES[0].value : "",
      fontSize: isText ? Math.round(active.fontSize || 24) : 24,
      textAlign: isText ? active.textAlign || "center" : "center",
      fill: typeof active.fill === "string" ? active.fill : "#0D0E1B",
      stroke: typeof active.stroke === "string" ? active.stroke : "",
      angle: Math.round(active.angle || 0),
    });
  }, []);

  const pushHistory = useCallback(
    (canvas) => {
      if (isRestoringHistoryRef.current) return;
      const snapshot = canvas.toObject(["dhStoragePath"]);
      const serialized = JSON.stringify(snapshot);

      const currentIdx = historyIdxRef.current;
      const currentSnap = historyRef.current[currentIdx];
      if (currentSnap === serialized) return;

      const trimmed = historyRef.current.slice(0, currentIdx + 1);
      trimmed.push(serialized);
      if (trimmed.length > 30) {
        trimmed.shift();
      }
      historyRef.current = trimmed;
      historyIdxRef.current = trimmed.length - 1;
      setCanUndo(historyIdxRef.current > 0);
      setCanRedo(false);
    },
    []
  );

  const serializeForParent = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return null;
    return {
      canvasData: canvas.toObject(["dhStoragePath"]),
      previewDataUrl: canvas.toDataURL({
        format: "png",
        multiplier: Math.min(1, 360 / geometry.canvasWidthPx),
      }),
    };
  }, [geometry.canvasWidthPx]);

  // Initialize Fabric.js v7 Canvas
  useEffect(() => {
    if (!canvasElRef.current) return undefined;

    const canvas = new fabric.Canvas(canvasElRef.current, {
      width: geometry.canvasWidthPx,
      height: geometry.canvasHeightPx,
      backgroundColor: "#FFFFFF",
      preserveObjectStacking: true,
      selection: true,
    });

    fabricRef.current = canvas;
    const initialZoom = computeFitZoom();
    setZoom(initialZoom);
    canvas.setDimensions(
      {
        width: `${Math.round(geometry.canvasWidthPx * initialZoom)}px`,
        height: `${Math.round(geometry.canvasHeightPx * initialZoom)}px`,
      },
      { cssOnly: true }
    );

    const refreshDiagnostics = (recordHistory = true) => {
      setObjectCount(canvas.getObjects().length);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      syncSelectionState(canvas);
      if (recordHistory) {
        pushHistory(canvas);
      }
      if (onCanvasDirty) {
        onCanvasDirty();
      }
    };

    const handleMovingOrScaling = (e) => {
      const target = e.target;
      if (!target) return;
      clampObjectToCanvas(target, geometry.canvasWidthPx, geometry.canvasHeightPx);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      syncSelectionState(canvas);
    };

    const handleModified = (e) => {
      if (e.target) {
        clampObjectToCanvas(e.target, geometry.canvasWidthPx, geometry.canvasHeightPx);
      }
      refreshDiagnostics(true);
    };

    canvas.on("object:moving", handleMovingOrScaling);
    canvas.on("object:scaling", handleMovingOrScaling);
    canvas.on("object:rotating", handleMovingOrScaling);
    canvas.on("object:modified", handleModified);
    canvas.on("text:changed", () => refreshDiagnostics(true));
    canvas.on("selection:created", () => syncSelectionState(canvas));
    canvas.on("selection:updated", () => syncSelectionState(canvas));
    canvas.on("selection:cleared", () => setSelectedProps(null));

    const abortController = new AbortController();

    async function loadInitialArtwork() {
      if (
        initialCanvasData &&
        Array.isArray(initialCanvasData.objects) &&
        initialCanvasData.objects.length > 0
      ) {
        try {
          isRestoringHistoryRef.current = true;
          await canvas.loadFromJSON(initialCanvasData, undefined, {
            signal: abortController.signal,
          });
          if (abortController.signal.aborted) return;
          canvas.getObjects().forEach((obj) => {
            obj.set({ lockScalingFlip: true });
            clampObjectToCanvas(obj, geometry.canvasWidthPx, geometry.canvasHeightPx);
          });
          canvas.requestRenderAll();
        } catch {
          // Ignore aborted load
        } finally {
          isRestoringHistoryRef.current = false;
        }
      } else {
        // Starter heading inside the safe zone so the canvas is immediately intuitive
        const starterText = new fabric.IText(product.name.toUpperCase(), {
          left: geometry.canvasWidthPx / 2,
          top: geometry.canvasHeightPx / 2,
          originX: "center",
          originY: "center",
          fontFamily: FONT_FAMILIES[0].value,
          fontSize: Math.max(16, Math.min(28, Math.round(geometry.safeBox.height * 0.22))),
          fill: "#0D0E1B",
          textAlign: "center",
          fontWeight: "bold",
        });
        canvas.add(starterText);
        clampObjectToCanvas(starterText, geometry.canvasWidthPx, geometry.canvasHeightPx);
        canvas.requestRenderAll();
      }

      const initialSnap = JSON.stringify(canvas.toObject(["dhStoragePath"]));
      historyRef.current = [initialSnap];
      historyIdxRef.current = 0;
      setCanUndo(false);
      setCanRedo(false);
      setObjectCount(canvas.getObjects().length);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      syncSelectionState(canvas);
    }

    void loadInitialArtwork();

    if (onCanvasReady) {
      onCanvasReady({
        getSnapshot: serializeForParent,
        validateBeforeSave: () => {
          const data = canvas.toObject(["dhStoragePath"]);
          return validateCanvasData(data, geometry);
        },
      });
    }

    return () => {
      abortController.abort();
      fabricRef.current = null;
      canvas.dispose();
    };
  }, [
    geometry,
    product.name,
    initialCanvasData,
    computeFitZoom,
    pushHistory,
    syncSelectionState,
    serializeForParent,
    onCanvasReady,
    onCanvasDirty,
  ]);

  // Apply CSS zoom cleanly without distorting logical canvas coordinates
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.setDimensions(
      {
        width: `${Math.round(geometry.canvasWidthPx * zoom)}px`,
        height: `${Math.round(geometry.canvasHeightPx * zoom)}px`,
      },
      { cssOnly: true }
    );
  }, [zoom, geometry.canvasWidthPx, geometry.canvasHeightPx]);

  // Toggle aspect-ratio locking on all existing objects
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.set({ uniformScaling: lockAspect });
  }, [lockAspect]);

  // Keyboard Delete support
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      const canvas = fabricRef.current;
      if (!canvas) return;
      const active = canvas.getActiveObject();
      if (!active || active.isEditing) return;

      e.preventDefault();
      canvas.remove(active);
      canvas.discardActiveObject();
      canvas.requestRenderAll();
      setObjectCount(canvas.getObjects().length);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      setSelectedProps(null);
      pushHistory(canvas);
      if (onCanvasDirty) onCanvasDirty();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [geometry, pushHistory, onCanvasDirty]);

  function addTextElement() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const textObj = new fabric.IText("Custom Print Text", {
      left: geometry.canvasWidthPx / 2,
      top: geometry.canvasHeightPx / 2,
      originX: "center",
      originY: "center",
      fontFamily: FONT_FAMILIES[0].value,
      fontSize: Math.max(14, Math.min(26, Math.round(geometry.safeBox.height * 0.18))),
      fill: "#0D0E1B",
      textAlign: "center",
    });
    canvas.add(textObj);
    clampObjectToCanvas(textObj, geometry.canvasWidthPx, geometry.canvasHeightPx);
    canvas.setActiveObject(textObj);
    canvas.requestRenderAll();
    setObjectCount(canvas.getObjects().length);
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    syncSelectionState(canvas);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  function addRectShape() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const w = Math.max(32, Math.round(geometry.safeBox.width * 0.35));
    const h = Math.max(24, Math.round(geometry.safeBox.height * 0.28));
    const rect = new fabric.Rect({
      left: geometry.canvasWidthPx / 2,
      top: geometry.canvasHeightPx / 2,
      originX: "center",
      originY: "center",
      width: w,
      height: h,
      rx: 6,
      ry: 6,
      fill: "#203230",
      stroke: "#5F8D6A",
      strokeWidth: 2,
    });
    canvas.add(rect);
    clampObjectToCanvas(rect, geometry.canvasWidthPx, geometry.canvasHeightPx);
    canvas.setActiveObject(rect);
    canvas.requestRenderAll();
    setObjectCount(canvas.getObjects().length);
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    syncSelectionState(canvas);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  function addCircleShape() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const radius = Math.max(14, Math.round(Math.min(geometry.safeBox.width, geometry.safeBox.height) * 0.16));
    const circle = new fabric.Circle({
      left: geometry.canvasWidthPx / 2,
      top: geometry.canvasHeightPx / 2,
      originX: "center",
      originY: "center",
      radius,
      fill: "#C87A3B",
    });
    canvas.add(circle);
    clampObjectToCanvas(circle, geometry.canvasWidthPx, geometry.canvasHeightPx);
    canvas.setActiveObject(circle);
    canvas.requestRenderAll();
    setObjectCount(canvas.getObjects().length);
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    syncSelectionState(canvas);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  async function handlePlaceImage(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setEditorMessage("");

    if (!isAuthenticated) {
      setEditorMessage("Please sign in to upload and place custom images securely.");
      return;
    }

    const lower = (file.name || "").toLowerCase();
    if (lower.endsWith(".ai")) {
      setEditorMessage(
        "Adobe Illustrator (.AI) files cannot be placed directly. Please export as PNG, JPEG, or SVG."
      );
      return;
    }
    if (lower.endsWith(".pdf")) {
      setEditorMessage(
        "To submit a multi-layer PDF directly, use the 'Upload Finished Artwork' tab above. For canvas placement, choose PNG, JPEG, or SVG."
      );
      return;
    }
    if (file.size > MAX_ARTWORK_UPLOAD_BYTES) {
      setEditorMessage("Image exceeds the 25 MB upload limit.");
      return;
    }

    setIsPlacingImage(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/artwork/upload", { method: "POST", body: formData });
      const data = await res.json();

      const imageUrl = data.file?.signedUrl || data.file?.streamUrl;
      if (!res.ok || !data.ok || !imageUrl) {
        setEditorMessage(data.error || "Could not upload image.");
        setIsPlacingImage(false);
        return;
      }

      const img = await fabric.FabricImage.fromURL(imageUrl, {
        crossOrigin: "anonymous",
      });

      const canvas = fabricRef.current;
      if (!canvas) return;

      const targetMaxW = geometry.safeBox.width * 0.65;
      const targetMaxH = geometry.safeBox.height * 0.65;
      const scale = Math.min(targetMaxW / (img.width || 100), targetMaxH / (img.height || 100), 1);

      img.set({
        left: geometry.canvasWidthPx / 2,
        top: geometry.canvasHeightPx / 2,
        originX: "center",
        originY: "center",
        scaleX: scale,
        scaleY: scale,
        dhStoragePath: data.file.storagePath,
      });

      canvas.add(img);
      clampObjectToCanvas(img, geometry.canvasWidthPx, geometry.canvasHeightPx);
      canvas.setActiveObject(img);
      canvas.requestRenderAll();
      setObjectCount(canvas.getObjects().length);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      syncSelectionState(canvas);
      pushHistory(canvas);
      if (onCanvasDirty) onCanvasDirty();
    } catch {
      setEditorMessage("Failed to load the uploaded image onto the canvas.");
    } finally {
      setIsPlacingImage(false);
    }
  }

  function updateSelectedProp(key, value) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;

    active.set(key, value);
    clampObjectToCanvas(active, geometry.canvasWidthPx, geometry.canvasHeightPx);
    canvas.requestRenderAll();
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    syncSelectionState(canvas);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  function deleteSelected() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;

    canvas.remove(active);
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    setObjectCount(canvas.getObjects().length);
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    setSelectedProps(null);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  async function duplicateSelected() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;

    const cloned = await active.clone(["dhStoragePath"]);
    cloned.set({
      left: (active.left || 0) + 12,
      top: (active.top || 0) + 12,
    });
    canvas.add(cloned);
    clampObjectToCanvas(cloned, geometry.canvasWidthPx, geometry.canvasHeightPx);
    canvas.setActiveObject(cloned);
    canvas.requestRenderAll();
    setObjectCount(canvas.getObjects().length);
    setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
    syncSelectionState(canvas);
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  function moveLayer(direction) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;
    if (direction === "up") canvas.bringObjectForward(active);
    else canvas.sendObjectBackwards(active);
    canvas.requestRenderAll();
    pushHistory(canvas);
    if (onCanvasDirty) onCanvasDirty();
  }

  async function handleUndoRedo(step) {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const nextIdx = historyIdxRef.current + step;
    if (nextIdx < 0 || nextIdx >= historyRef.current.length) return;

    isRestoringHistoryRef.current = true;
    try {
      await canvas.loadFromJSON(JSON.parse(historyRef.current[nextIdx]));
      historyIdxRef.current = nextIdx;
      setCanUndo(nextIdx > 0);
      setCanRedo(nextIdx < historyRef.current.length - 1);
      canvas.requestRenderAll();
      setObjectCount(canvas.getObjects().length);
      setSafeWarnings(inspectSafeZoneWarnings(canvas, geometry));
      setSelectedProps(null);
      if (onCanvasDirty) onCanvasDirty();
    } finally {
      isRestoringHistoryRef.current = false;
    }
  }

  function handleExportPng() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    setEditorMessage("");

    const check = validateCanvasData(canvas.toObject(["dhStoragePath"]), geometry);
    if (!check.ok) {
      setEditorMessage(check.error);
      return;
    }

    canvas.discardActiveObject();
    canvas.requestRenderAll();

    try {
      const dataUrl = canvas.toDataURL({
        format: "png",
        multiplier: geometry.exportMultiplier,
      });

      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${product.slug}-${geometry.widthMm}x${geometry.heightMm}mm-preview.png`;
      a.click();
    } catch {
      setEditorMessage(
        "Unable to export PNG because an external image blocked canvas export."
      );
    }
  }

  function handleExportSvg() {
    const canvas = fabricRef.current;
    if (!canvas) return;
    setEditorMessage("");

    const check = validateCanvasData(canvas.toObject(["dhStoragePath"]), geometry);
    if (!check.ok) {
      setEditorMessage(check.error);
      return;
    }

    const svgString = canvas.toSVG();
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${product.slug}-${geometry.widthMm}x${geometry.heightMm}mm-artwork.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const displayW = Math.round(geometry.canvasWidthPx * zoom);
  const displayH = Math.round(geometry.canvasHeightPx * zoom);
  const trimLeftPx = Math.round(geometry.trimBox.left * zoom);
  const trimTopPx = Math.round(geometry.trimBox.top * zoom);
  const trimWidthPx = Math.round(geometry.trimBox.width * zoom);
  const trimHeightPx = Math.round(geometry.trimBox.height * zoom);
  const safeLeftPx = Math.round(geometry.safeBox.left * zoom);
  const safeTopPx = Math.round(geometry.safeBox.top * zoom);
  const safeWidthPx = Math.round(geometry.safeBox.width * zoom);
  const safeHeightPx = Math.round(geometry.safeBox.height * zoom);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cream-dark bg-paper p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={addTextElement}
            className="inline-flex items-center gap-1.5 rounded-md bg-navy px-3 py-1.5 text-xs font-semibold text-cream hover:bg-navy-soft"
          >
            <Type className="h-3.5 w-3.5 text-accent" />
            Add Text
          </button>

          <button
            type="button"
            onClick={addRectShape}
            className="inline-flex items-center gap-1.5 rounded-md border border-cream-dark bg-cream px-3 py-1.5 text-xs font-medium text-navy hover:border-navy/35"
          >
            <Square className="h-3.5 w-3.5 text-sage" />
            Rectangle
          </button>

          <button
            type="button"
            onClick={addCircleShape}
            className="inline-flex items-center gap-1.5 rounded-md border border-cream-dark bg-cream px-3 py-1.5 text-xs font-medium text-navy hover:border-navy/35"
          >
            <CircleIcon className="h-3.5 w-3.5 text-accent" />
            Circle
          </button>

          <input
            ref={imageInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.svg,.ai,.pdf"
            onChange={handlePlaceImage}
            className="hidden"
          />
          <button
            type="button"
            disabled={isPlacingImage}
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-cream-dark bg-cream px-3 py-1.5 text-xs font-medium text-navy hover:border-navy/35 disabled:opacity-60"
          >
            {isPlacingImage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5 text-sage" />
            )}
            Place Logo / Image
          </button>
        </div>

        {/* History & Zoom Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => handleUndoRedo(-1)}
            title="Undo"
            className="rounded-md border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35 disabled:opacity-40"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => handleUndoRedo(1)}
            title="Redo"
            className="rounded-md border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35 disabled:opacity-40"
          >
            <Redo2 className="h-4 w-4" />
          </button>

          <span className="mx-1 h-5 w-px bg-cream-dark" />

          <button
            type="button"
            onClick={() => setZoom((z) => Number(Math.max(0.25, z - 0.15).toFixed(2)))}
            title="Zoom out"
            className="rounded-md border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[46px] text-center font-mono text-xs text-navy">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Number(Math.min(2, z + 0.15).toFixed(2)))}
            title="Zoom in"
            className="rounded-md border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(computeFitZoom())}
            className="inline-flex items-center gap-1 rounded-md border border-cream-dark bg-cream px-2.5 py-1.5 font-mono text-[11px] text-navy hover:border-navy/35"
          >
            <Maximize className="h-3 w-3" />
            Fit
          </button>
        </div>
      </div>

      {editorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{editorMessage}</span>
        </div>
      )}

      {safeWarnings.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>Safe Print Zone Warning (elements may be trimmed or close to edge)</span>
          </div>
          <ul className="mt-1 list-disc pl-6">
            {safeWarnings.slice(0, 3).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Main Canvas Stage + Inspector */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Interactive Print Stage */}
        <div
          ref={stageRef}
          className="flex flex-col items-center justify-center overflow-auto rounded-xl border border-cream-dark bg-cream/80 bg-print-grid p-6 lg:col-span-8"
        >
          <div className="mb-3 flex flex-wrap items-center justify-center gap-4 font-mono text-[10px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs border border-amber-600 bg-amber-100" />
              Bleed (+{geometry.bleedMm}mm)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs border border-navy" />
              Trim ({geometry.widthMm}×{geometry.heightMm}mm)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs border border-dashed border-sage" />
              Safe Zone (-{geometry.safeMarginMm}mm)
            </span>
          </div>

          <div
            className="relative shadow-lg"
            style={{ width: `${displayW}px`, height: `${displayH}px` }}
          >
            <canvas ref={canvasElRef} />

            {/* Non-interactive Print Boundary Overlays (never saved into artwork JSON or exported PNG) */}
            <div
              className="pointer-events-none absolute inset-0 border border-amber-600/60"
              aria-hidden="true"
            >
              {/* Trim Line */}
              <div
                style={{
                  left: `${trimLeftPx}px`,
                  top: `${trimTopPx}px`,
                  width: `${trimWidthPx}px`,
                  height: `${trimHeightPx}px`,
                }}
                className="absolute border border-navy/75"
              />
              {/* Safe Printable Area */}
              <div
                style={{
                  left: `${safeLeftPx}px`,
                  top: `${safeTopPx}px`,
                  width: `${safeWidthPx}px`,
                  height: `${safeHeightPx}px`,
                }}
                className="absolute border border-dashed border-sage"
              />
            </div>
          </div>

          <p className="mt-3 font-mono text-[11px] text-muted">
            Double-click any text to edit inline · Elements are clamped inside the bleed canvas ({objectCount}{" "}
            {objectCount === 1 ? "object" : "objects"})
          </p>
        </div>

        {/* Right Element Inspector & Export */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-xl border border-cream-dark bg-paper p-4">
            <div className="flex items-center justify-between border-b border-cream-dark pb-2.5">
              <h3 className="font-heading text-sm font-bold text-navy">Element Properties</h3>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[10px] text-muted">
                <input
                  type="checkbox"
                  checked={lockAspect}
                  onChange={(e) => setLockAspect(e.target.checked)}
                  className="accent-navy"
                />
                Lock ratio
              </label>
            </div>

            {!selectedProps ? (
              <p className="py-6 text-center text-xs text-muted">
                Select any text, shape, or image on the canvas to edit properties, rotate, reorder,
                or delete.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {selectedProps.isText && (
                  <>
                    <div>
                      <label className="block font-mono text-[10px] text-muted uppercase">
                        Text Content
                      </label>
                      <input
                        type="text"
                        value={selectedProps.text}
                        onChange={(e) => updateSelectedProp("text", e.target.value)}
                        className="mt-1 w-full rounded border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-xs text-navy focus:border-navy focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-mono text-[10px] text-muted uppercase">
                          Font
                        </label>
                        <select
                          value={selectedProps.fontFamily}
                          onChange={(e) => updateSelectedProp("fontFamily", e.target.value)}
                          className="mt-1 w-full rounded border border-cream-dark bg-cream/60 px-2 py-1.5 text-xs text-navy focus:border-navy focus:outline-none"
                        >
                          {FONT_FAMILIES.map((f) => (
                            <option key={f.label} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-mono text-[10px] text-muted uppercase">
                          Size (px)
                        </label>
                        <input
                          type="number"
                          min={8}
                          max={240}
                          value={selectedProps.fontSize}
                          onChange={(e) =>
                            updateSelectedProp("fontSize", Math.max(8, Number(e.target.value) || 16))
                          }
                          className="mt-1 w-full rounded border border-cream-dark bg-cream/60 px-2.5 py-1.5 font-mono text-xs text-navy focus:border-navy focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-mono text-[10px] text-muted uppercase">
                        Alignment
                      </label>
                      <div className="mt-1 flex gap-1.5">
                        {[
                          { align: "left", Icon: AlignLeft },
                          { align: "center", Icon: AlignCenter },
                          { align: "right", Icon: AlignRight },
                        ].map(({ align, Icon }) => (
                          <button
                            key={align}
                            type="button"
                            onClick={() => updateSelectedProp("textAlign", align)}
                            className={`flex-1 rounded border p-1.5 ${
                              selectedProps.textAlign === align
                                ? "border-navy bg-navy text-cream"
                                : "border-cream-dark bg-cream text-navy"
                            }`}
                          >
                            <Icon className="mx-auto h-3.5 w-3.5" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">
                    Color
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {COLOR_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => updateSelectedProp("fill", hex)}
                        style={{ backgroundColor: hex }}
                        className={`h-6 w-6 rounded border ${
                          selectedProps.fill.toUpperCase() === hex
                            ? "ring-2 ring-accent ring-offset-1"
                            : "border-navy/20"
                        }`}
                        title={hex}
                      />
                    ))}
                    <input
                      type="color"
                      value={selectedProps.fill.startsWith("#") ? selectedProps.fill : "#0D0E1B"}
                      onChange={(e) => updateSelectedProp("fill", e.target.value)}
                      className="h-6 w-8 cursor-pointer rounded border border-cream-dark bg-transparent p-0"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">
                    Rotation ({selectedProps.angle}°)
                  </label>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={selectedProps.angle}
                    onChange={(e) => updateSelectedProp("angle", Number(e.target.value))}
                    className="mt-1 w-full accent-accent"
                  />
                </div>

                {/* Layer & Delete Actions */}
                <div className="grid grid-cols-4 gap-1.5 border-t border-cream-dark pt-3">
                  <button
                    type="button"
                    onClick={() => moveLayer("up")}
                    title="Bring forward"
                    className="rounded border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35"
                  >
                    <ArrowUp className="mx-auto h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveLayer("down")}
                    title="Send backward"
                    className="rounded border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35"
                  >
                    <ArrowDown className="mx-auto h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={duplicateSelected}
                    title="Duplicate"
                    className="rounded border border-cream-dark bg-cream p-1.5 text-navy hover:border-navy/35"
                  >
                    <Copy className="mx-auto h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete selected"
                    className="rounded border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="mx-auto h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Export Artwork Card */}
          <div className="rounded-xl border border-cream-dark bg-paper p-4">
            <h3 className="font-heading text-sm font-bold text-navy">Export Preview Artwork</h3>
            <p className="mt-1 font-mono text-[11px] text-muted">
              Output: {geometry.exportWidthPx} × {geometry.exportHeightPx} px (
              {geometry.widthMm + geometry.bleedMm * 2} × {geometry.heightMm + geometry.bleedMm * 2}{" "}
              mm incl. bleed · target {geometry.dpi} DPI
              {geometry.isResolutionCapped ? ", browser-capped at 4096px" : ""})
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportPng}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-navy px-3 py-2 text-xs font-semibold text-cream hover:bg-navy-soft"
              >
                <Download className="h-3.5 w-3.5 text-accent" />
                Export PNG
              </button>
              <button
                type="button"
                onClick={handleExportSvg}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-cream-dark bg-cream px-3 py-2 text-xs font-medium text-navy hover:border-navy/35"
              >
                <Download className="h-3.5 w-3.5 text-sage" />
                Export SVG
              </button>
            </div>
            <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
              Browser exports are artwork previews. Final press-ready PDFs with crop marks are
              generated server-side after proof approval (Phases 7–8).
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
