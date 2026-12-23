"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Info,
  Loader2,
  Lock,
  Palette,
  Plus,
  Save,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import ArtworkCanvas from "@/components/designer/ArtworkCanvas";
import UploadArtworkPanel from "@/components/designer/UploadArtworkPanel";
import { useCart } from "@/components/cart/CartProvider";
import { formatCurrency, getTaxInclusiveLabel } from "@/lib/config";

export default function DesignerWorkspace({
  product,
  pricing,
  geometry,
  isAuthenticated,
  initialDesign = null,
  initialSignedArtworkUrl = null,
  loginUrl,
}) {
  const router = useRouter();
  const canvasApiRef = useRef(null);
  const { addItem } = useCart();

  const [mode, setMode] = useState(
    initialDesign?.source_type === "upload" ? "upload" : "canvas"
  );
  const [activeDesignId, setActiveDesignId] = useState(initialDesign?.id || null);
  const [designName, setDesignName] = useState(
    initialDesign?.name || `${product.name} Design`
  );
  const [canvasSeedData, setCanvasSeedData] = useState(
    initialDesign?.source_type === "canvas" ? initialDesign.canvas_data : null
  );
  const [uploadedFile, setUploadedFile] = useState(() => {
    if (initialDesign?.source_type === "upload" && initialDesign.uploaded_file_path) {
      return {
        storagePath: initialDesign.uploaded_file_path,
        mimeType: initialDesign.uploaded_file_type || "application/pdf",
        signedUrl: initialSignedArtworkUrl || null,
        originalName: initialDesign.uploaded_file_path.split("/").pop(),
        sizeBytes: null,
      };
    }
    return null;
  });

  const [savedDesigns, setSavedDesigns] = useState([]);
  const [canvasKey, setCanvasKey] = useState(0);
  const [isLoadingDesigns, setIsLoadingDesigns] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [statusMessage, setStatusMessage] = useState({ type: "", text: "" });
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const { configuration, breakdown } = pricing;

  const fetchSavedDesigns = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await fetch("/api/designs");
      const data = await res.json();
      if (res.ok && data.ok) {
        setSavedDesigns(data.designs || []);
      }
    } catch {
      // Ignore background list failure
    } finally {
      setIsLoadingDesigns(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let active = true;

    async function loadInitialDesigns() {
      try {
        const res = await fetch("/api/designs");
        const data = await res.json();
        if (active && res.ok && data.ok) {
          setSavedDesigns(data.designs || []);
        }
      } catch {
        // Ignore background list failure
      }
    }

    void loadInitialDesigns();
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const handleCanvasReady = useCallback((api) => {
    canvasApiRef.current = api;
  }, []);

  const handleCanvasDirty = useCallback(() => {
    setHasUnsavedChanges(true);
  }, []);

  async function handleSaveDesign({ asNew = false } = {}) {
    setStatusMessage({ type: "", text: "" });

    if (!isAuthenticated) {
      setStatusMessage({
        type: "error",
        text: "Please sign in to save designs to your customer account.",
      });
      return;
    }

    const trimmedName = designName.trim();
    if (trimmedName.length < 2) {
      setStatusMessage({
        type: "error",
        text: "Please enter a design name (at least 2 characters).",
      });
      return;
    }

    let payload = {
      name: trimmedName,
      sourceType: mode,
      configuration: {
        productId: configuration.productId,
        slug: configuration.slug,
        widthMm: configuration.widthMm,
        heightMm: configuration.heightMm,
        material: configuration.material,
        orientation: configuration.orientation,
        quantity: configuration.quantity,
      },
    };

    if (mode === "canvas") {
      if (!canvasApiRef.current) {
        setStatusMessage({ type: "error", text: "Canvas editor is still initializing." });
        return;
      }

      const check = canvasApiRef.current.validateBeforeSave();
      if (!check.ok) {
        setStatusMessage({ type: "error", text: check.error });
        return;
      }

      const snapshot = canvasApiRef.current.getSnapshot();
      payload = {
        ...payload,
        canvasData: snapshot.canvasData,
        previewUrl: snapshot.previewDataUrl,
      };
    } else {
      if (!uploadedFile?.storagePath) {
        setStatusMessage({
          type: "error",
          text: "Please upload an artwork file before saving.",
        });
        return;
      }
      payload = {
        ...payload,
        uploadedFilePath: uploadedFile.storagePath,
        uploadedFileType: uploadedFile.mimeType,
      };
    }

    setIsSaving(true);
    try {
      const isUpdate = Boolean(activeDesignId) && !asNew;
      const endpoint = isUpdate ? `/api/designs/${activeDesignId}` : "/api/designs";
      const method = isUpdate ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Unable to save design.",
        });
        setIsSaving(false);
        return;
      }

      setActiveDesignId(data.design.id);
      setHasUnsavedChanges(false);
      setStatusMessage({
        type: "success",
        text: isUpdate
          ? `Design "${data.design.name}" updated.`
          : `Design "${data.design.name}" saved to your account.`,
      });
      await fetchSavedDesigns();
    } catch {
      setStatusMessage({
        type: "error",
        text: "Network error while saving your design.",
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleLoadDesign(designId) {
    setStatusMessage({ type: "", text: "" });
    try {
      const res = await fetch(`/api/designs/${designId}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.design) {
        setStatusMessage({ type: "error", text: data.error || "Could not load design." });
        return;
      }

      const loaded = data.design;
      const cfg = loaded.configuration || {};

      // If the saved design belongs to a different product/size, reload the route
      // so the authoritative server geometry & pricing update cleanly.
      if (
        cfg.slug &&
        (cfg.slug !== configuration.slug ||
          Number(cfg.widthMm) !== Number(configuration.widthMm) ||
          Number(cfg.heightMm) !== Number(configuration.heightMm))
      ) {
        router.push(`/designer?designId=${loaded.id}`);
        return;
      }

      setActiveDesignId(loaded.id);
      setDesignName(loaded.name);
      setHasUnsavedChanges(false);

      if (loaded.source_type === "upload") {
        setMode("upload");
        setUploadedFile({
          storagePath: loaded.uploaded_file_path,
          mimeType: loaded.uploaded_file_type,
          signedUrl: data.signedArtworkUrl || null,
          originalName: loaded.uploaded_file_path?.split("/").pop() || loaded.name,
          sizeBytes: null,
        });
      } else {
        setMode("canvas");
        setCanvasSeedData(loaded.canvas_data || {});
        setCanvasKey((k) => k + 1);
      }

      setStatusMessage({
        type: "success",
        text: `Loaded "${loaded.name}".`,
      });
    } catch {
      setStatusMessage({ type: "error", text: "Failed to load saved design." });
    }
  }

  async function handleDeleteDesign(designId) {
    setDeletingId(designId);
    setStatusMessage({ type: "", text: "" });

    try {
      const res = await fetch(`/api/designs/${designId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatusMessage({ type: "error", text: data.error || "Could not delete design." });
        return;
      }

      if (activeDesignId === designId) {
        setActiveDesignId(null);
      }
      setSavedDesigns((prev) => prev.filter((item) => item.id !== designId));
      setStatusMessage({ type: "success", text: "Saved design deleted." });
    } catch {
      setStatusMessage({ type: "error", text: "Failed to delete design." });
    } finally {
      setDeletingId(null);
    }
  }

  function handleAddDesignToCart() {
    if (hasUnsavedChanges || !activeDesignId) {
      setStatusMessage({
        type: "error",
        text: isAuthenticated
          ? "Please save your artwork design first so it can be attached to your order."
          : "Please sign in and save your artwork before adding it to checkout.",
      });
      return;
    }

    addItem({
      productId: configuration.productId,
      slug: configuration.slug,
      productName: configuration.productName,
      widthMm: configuration.widthMm,
      heightMm: configuration.heightMm,
      material: configuration.material,
      orientation: configuration.orientation,
      quantity: configuration.quantity,
      designId: activeDesignId,
      designName: designName.trim() || `${configuration.productName} Design`,
    });

    router.push("/checkout");
  }

  function handleStartBlank() {
    setActiveDesignId(null);
    setDesignName(`${product.name} Design`);
    setUploadedFile(null);
    setCanvasSeedData({ objects: [] });
    setCanvasKey((k) => k + 1);
    setHasUnsavedChanges(false);
    setStatusMessage({ type: "", text: "" });
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
      {/* Top Breadcrumb & Save Bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-cream-dark pb-6 lg:flex-row lg:items-end">
        <div>
          <Link
            href={`/products/${configuration.slug}`}
            className="inline-flex items-center gap-1.5 font-mono text-xs text-muted hover:text-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to {configuration.productName} Configurator
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading text-2xl font-bold text-navy sm:text-3xl">
              {configuration.productName} — Artwork Studio
            </h1>
            <span className="rounded bg-sage-soft px-2.5 py-0.5 font-mono text-xs font-medium text-forest">
              {configuration.widthMm} × {configuration.heightMm} mm · +{configuration.bleedMm}mm bleed
            </span>
          </div>
        </div>

        {/* Save Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={designName}
            onChange={(e) => setDesignName(e.target.value)}
            placeholder="Design title"
            aria-label="Design name"
            className="w-56 rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          />

          {isAuthenticated ? (
            <>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSaveDesign({ asNew: false })}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-accent-hover disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {activeDesignId ? "Update Design" : "Save Design"}
              </button>

              {activeDesignId && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSaveDesign({ asNew: true })}
                  className="inline-flex items-center gap-1.5 rounded-md border border-navy/20 bg-paper px-3 py-2 text-xs font-semibold text-navy hover:border-navy/40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save as Copy
                </button>
              )}
            </>
          ) : (
            <Link
              href={loginUrl}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
            >
              <Lock className="h-4 w-4" />
              Sign In to Save
            </Link>
          )}
        </div>
      </div>

      {/* Save / Error Banner */}
      {statusMessage.text && (
        <div
          role={statusMessage.type === "error" ? "alert" : "status"}
          className={`mt-5 flex items-center gap-2.5 rounded-lg border p-3.5 text-sm ${
            statusMessage.type === "error"
              ? "border-red-300 bg-red-50 text-red-800"
              : "border-sage/40 bg-sage-soft/70 text-forest"
          }`}
        >
          {statusMessage.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-sage" />
          )}
          <span>{statusMessage.text}</span>
          {hasUnsavedChanges && statusMessage.type !== "success" && (
            <span className="ml-auto font-mono text-[11px]">Unsaved edits</span>
          )}
        </div>
      )}

      {/* Mode Switcher */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-cream-dark bg-paper p-1">
          <button
            type="button"
            onClick={() => setMode("canvas")}
            className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors ${
              mode === "canvas"
                ? "bg-navy text-cream"
                : "text-muted hover:text-navy"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            In-Browser Artwork Editor
          </button>
          <button
            type="button"
            onClick={() => setMode("upload")}
            className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors ${
              mode === "upload"
                ? "bg-navy text-cream"
                : "text-muted hover:text-navy"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Finished Artwork (PDF / SVG / PNG)
          </button>
        </div>

        <button
          type="button"
          onClick={handleStartBlank}
          className="font-mono text-xs text-muted underline-offset-4 hover:text-navy hover:underline"
        >
          Reset to blank canvas
        </button>
      </div>

      {/* Main Workspace Grid */}
      <div className="mt-5 grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-9">
          {mode === "canvas" ? (
            <ArtworkCanvas
              key={`${configuration.slug}-${configuration.widthMm}x${configuration.heightMm}-${canvasKey}`}
              geometry={geometry}
              product={product}
              initialCanvasData={canvasSeedData}
              isAuthenticated={isAuthenticated}
              onCanvasReady={handleCanvasReady}
              onCanvasDirty={handleCanvasDirty}
            />
          ) : (
            <UploadArtworkPanel
              isAuthenticated={isAuthenticated}
              loginUrl={loginUrl}
              uploadedFile={uploadedFile}
              geometry={geometry}
              onUploaded={(file) => {
                setUploadedFile(file);
                setHasUnsavedChanges(true);
              }}
              onClear={() => {
                setUploadedFile(null);
                setHasUnsavedChanges(true);
              }}
            />
          )}
        </div>

        {/* Sidebar: Authoritative Config, Saved Designs & Next Step */}
        <aside className="space-y-5 xl:col-span-3">
          {/* Verified Print & Pricing Spec */}
          <div className="rounded-xl border border-cream-dark bg-paper p-5">
            <div className="flex items-center justify-between border-b border-cream-dark pb-3">
              <h2 className="font-heading text-sm font-bold text-navy">
                Verified Job Specs
              </h2>
              <Link
                href={`/products/${configuration.slug}`}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Edit
              </Link>
            </div>

            <dl className="mt-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Trim Size</dt>
                <dd className="font-mono font-semibold text-navy">
                  {configuration.widthMm} × {configuration.heightMm} mm
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Bleed / DPI</dt>
                <dd className="font-mono text-navy">
                  {configuration.bleedMm}mm · {configuration.dpi} DPI
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Material</dt>
                <dd className="text-right text-navy">{configuration.material}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Orientation</dt>
                <dd className="text-navy">{configuration.orientation}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Quantity</dt>
                <dd className="font-mono text-navy">
                  {configuration.quantity.toLocaleString("en-IN")}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-t border-cream-dark pt-2.5">
                <dt className="font-semibold text-navy">
                  Total ({getTaxInclusiveLabel()})
                </dt>
                <dd className="font-mono text-sm font-bold text-accent">
                  {formatCurrency(breakdown.finalTotal, { showDecimals: true })}
                </dd>
              </div>
            </dl>
          </div>

          {/* Saved Designs Panel */}
          <div className="rounded-xl border border-cream-dark bg-paper p-5">
            <div className="flex items-center justify-between border-b border-cream-dark pb-3">
              <div className="flex items-center gap-1.5">
                <FolderOpen className="h-4 w-4 text-sage" />
                <h2 className="font-heading text-sm font-bold text-navy">
                  Your Saved Designs
                </h2>
              </div>
              {isAuthenticated && (
                <span className="font-mono text-[11px] text-muted">
                  {savedDesigns.length}
                </span>
              )}
            </div>

            {!isAuthenticated ? (
              <div className="mt-3 space-y-3 text-xs text-muted">
                <p>Sign in to view, reopen, update, or delete your saved artwork designs.</p>
                <Link
                  href={loginUrl}
                  className="inline-flex w-full items-center justify-center rounded-md border border-navy/20 bg-cream px-3 py-2 font-semibold text-navy hover:border-navy/40"
                >
                  Sign In
                </Link>
              </div>
            ) : isLoadingDesigns ? (
              <p className="py-5 text-center font-mono text-xs text-muted">
                Loading saved designs...
              </p>
            ) : savedDesigns.length === 0 ? (
              <p className="py-4 text-xs text-muted">
                No saved designs yet. Click <strong>Save Design</strong> above to store your
                first artwork.
              </p>
            ) : (
              <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
                {savedDesigns.map((item) => {
                  const isActive = item.id === activeDesignId;
                  return (
                    <li
                      key={item.id}
                      className={`rounded-lg border p-2.5 text-xs ${
                        isActive
                          ? "border-navy bg-navy/5"
                          : "border-cream-dark bg-cream/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleLoadDesign(item.id)}
                          className="text-left font-semibold text-navy hover:text-accent"
                        >
                          {item.name}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => handleDeleteDesign(item.id)}
                          title="Delete saved design"
                          className="text-muted hover:text-red-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        {item.products?.name || item.configuration?.productName || "Print"} ·{" "}
                        {item.source_type === "upload" ? "Uploaded file" : "Canvas"}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Workflow Next Step */}
          <div className="rounded-xl border border-sage/35 bg-sage-soft/50 p-4 text-xs text-forest">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
              <div className="space-y-3">
                <div>
                  <p className="font-semibold text-navy">Next Step: Checkout</p>
                  <p className="mt-1 leading-relaxed">
                    Save your design first, then add it directly to your order cart for checkout.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleAddDesignToCart}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-navy px-3 py-2 text-xs font-semibold text-cream transition-colors hover:bg-navy-soft"
                >
                  <ShoppingBag className="h-3.5 w-3.5 text-accent" />
                  Add with Design &amp; Checkout
                </button>

                <Link
                  href="/checkout"
                  className="inline-flex items-center gap-1 font-semibold text-navy hover:text-accent"
                >
                  Open Order Cart
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
