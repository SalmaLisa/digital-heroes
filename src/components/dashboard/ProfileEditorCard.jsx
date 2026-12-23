"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Pencil, Save, User, X } from "lucide-react";

import { extractProfileAddressFields } from "@/lib/checkout-prefill";

/**
 * Interactive customer account & shipping-address card on `/dashboard`.
 * Updates ONLY allowlisted fields through `PATCH /api/profile`.
 */
export default function ProfileEditorCard({ initialProfile, userEmail, role }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialProfile || {});
  const [isEditing, setIsEditing] = useState(false);

  const initialAddr = extractProfileAddressFields(initialProfile?.shipping_address);
  const [fullName, setFullName] = useState(initialProfile?.full_name || "");
  const [companyName, setCompanyName] = useState(initialProfile?.company_name || "");
  const [phone, setPhone] = useState(initialProfile?.phone || "");
  const [line1, setLine1] = useState(initialAddr.line1);
  const [line2, setLine2] = useState(initialAddr.line2);
  const [city, setCity] = useState(initialAddr.city);
  const [stateName, setStateName] = useState(initialAddr.state);
  const [postalCode, setPostalCode] = useState(initialAddr.postalCode);
  const [country, setCountry] = useState(initialAddr.country);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  function openEditMode() {
    const addr = extractProfileAddressFields(profile?.shipping_address);
    setFullName(profile?.full_name || "");
    setCompanyName(profile?.company_name || "");
    setPhone(profile?.phone || "");
    setLine1(addr.line1);
    setLine2(addr.line2);
    setCity(addr.city);
    setStateName(addr.state);
    setPostalCode(addr.postalCode);
    setCountry(addr.country);
    setErrorMessage("");
    setSuccessMessage("");
    setIsEditing(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          companyName,
          phone,
          shippingAddress: {
            line1,
            line2,
            city,
            state: stateName,
            postalCode,
            country,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMessage(data?.error || "Unable to update profile right now.");
        return;
      }

      setProfile(data.profile);
      setIsEditing(false);
      setSuccessMessage("Profile & default shipping details saved.");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("dh-auth-changed"));
      }
      router.refresh();
    } catch {
      setErrorMessage("Network error while updating your profile.");
    } finally {
      setIsSaving(false);
    }
  }

  const displayAddr = extractProfileAddressFields(profile?.shipping_address);
  const hasAddress = Boolean(
    displayAddr.line1 ||
      displayAddr.line2 ||
      displayAddr.city ||
      displayAddr.state ||
      displayAddr.postalCode ||
      displayAddr.country
  );

  return (
    <div className="rounded-xl border border-cream-dark bg-paper p-6">
      <div className="flex items-center justify-between gap-2 border-b border-cream-dark pb-4">
        <div className="flex items-center gap-2">
          <User className="h-4 w-4 text-sage" />
          <h2 className="font-heading text-base font-bold text-navy">Account Summary</h2>
        </div>

        {!isEditing && (
          <button
            type="button"
            onClick={openEditMode}
            className="inline-flex items-center gap-1 rounded border border-navy/20 bg-cream px-2.5 py-1 font-mono text-[11px] font-semibold text-navy hover:border-navy/40"
          >
            <Pencil className="h-3 w-3 text-accent" />
            Edit Profile
          </button>
        )}
      </div>

      {successMessage && (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 rounded-lg border border-sage/40 bg-sage-soft px-3 py-2 text-xs text-forest"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {!isEditing ? (
        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="font-mono text-xs text-muted uppercase">Full Name</dt>
            <dd className="text-right font-medium text-navy">{profile?.full_name || "—"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-mono text-xs text-muted uppercase">Email</dt>
            <dd className="truncate font-mono text-xs text-ink">{userEmail}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-mono text-xs text-muted uppercase">Role</dt>
            <dd className="rounded bg-sage-soft px-2 py-0.5 font-mono text-xs font-medium text-forest uppercase">
              {role}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-mono text-xs text-muted uppercase">Company</dt>
            <dd className="text-right text-muted">{profile?.company_name || "Not set yet"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-mono text-xs text-muted uppercase">Phone</dt>
            <dd className="text-right font-mono text-xs text-ink">
              {profile?.phone || "Not set yet"}
            </dd>
          </div>
          <div className="border-t border-cream-dark pt-3">
            <dt className="font-mono text-xs text-muted uppercase">Default Shipping</dt>
            <dd className="mt-2 text-xs leading-relaxed text-ink">
              {hasAddress ? (
                <div className="space-y-1.5 rounded-lg border border-cream-dark bg-cream/40 p-3">
                  {displayAddr.line1 && (
                    <div>
                      <span className="font-mono text-[10px] text-muted uppercase">Street: </span>
                      <span className="block font-medium text-navy">{displayAddr.line1}</span>
                    </div>
                  )}
                  {displayAddr.line2 && (
                    <div>
                      <span className="font-mono text-[10px] text-muted uppercase">
                        Landmark / Unit:{" "}
                      </span>
                      <span className="block text-ink">{displayAddr.line2}</span>
                    </div>
                  )}
                  {(displayAddr.city || displayAddr.state) && (
                    <div>
                      <span className="font-mono text-[10px] text-muted uppercase">
                        City / State:{" "}
                      </span>
                      <span className="block text-ink">
                        {[displayAddr.city, displayAddr.state].filter(Boolean).join(", ")}
                      </span>
                    </div>
                  )}
                  {displayAddr.postalCode && (
                    <div>
                      <span className="font-mono text-[10px] text-muted uppercase">
                        Postal / PIN:{" "}
                      </span>
                      <span className="font-mono text-ink">{displayAddr.postalCode}</span>
                    </div>
                  )}
                  <div>
                    <span className="font-mono text-[10px] text-muted uppercase">Country: </span>
                    <span className={displayAddr.country ? "font-medium text-navy" : "text-muted"}>
                      {displayAddr.country || "Not set yet"}
                    </span>
                  </div>
                </div>
              ) : (
                <span className="text-muted">No default shipping address saved yet.</span>
              )}
            </dd>
          </div>
        </dl>
      ) : (
        <form onSubmit={handleSave} className="mt-4 space-y-3 text-xs">
          <div>
            <label className="block font-mono text-[10px] font-semibold text-navy uppercase">
              Full Name *
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] font-semibold text-navy uppercase">
              Company Name
            </label>
            <input
              type="text"
              maxLength={120}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Optional"
              className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] font-semibold text-navy uppercase">
              Phone Number
            </label>
            <input
              type="tel"
              maxLength={30}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 font-mono text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
            />
          </div>

          <div className="border-t border-cream-dark pt-3">
            <p className="font-mono text-[10px] font-semibold text-muted uppercase">
              Default Shipping Address (Prefills Checkout)
            </p>
            <div className="mt-2 space-y-2.5">
              <div>
                <label className="block font-mono text-[10px] text-muted uppercase">
                  Street Address
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="Street Address Line 1"
                  className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] text-muted uppercase">
                  Landmark / Unit (Optional)
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={line2}
                  onChange={(e) => setLine2(e.target.value)}
                  placeholder="Apartment, Suite, Building (Optional)"
                  className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">City</label>
                  <input
                    type="text"
                    maxLength={80}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="City"
                    className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">
                    State / Region
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    placeholder="State / Division"
                    className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">
                    Postal / PIN Code
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="PIN / Postal Code"
                    className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 font-mono text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] text-muted uppercase">
                    Country
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="e.g., Bangladesh or India"
                    className="mt-1 w-full rounded-md border border-cream-dark bg-cream/60 px-2.5 py-1.5 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setIsEditing(false);
                setErrorMessage("");
              }}
              className="inline-flex items-center gap-1 rounded border border-cream-dark bg-cream px-3 py-1.5 font-mono text-[11px] font-medium text-muted hover:text-navy"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded bg-navy px-3.5 py-1.5 font-mono text-[11px] font-semibold text-cream hover:bg-navy-soft disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Save className="h-3 w-3 text-accent" />
              )}
              Save Profile
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
