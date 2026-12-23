"use client";

import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore } from "react";

const STORAGE_KEY = "dh_order_cart_v1";
const CART_EVENT = "dh-cart-updated";
const EMPTY_CART = [];

let cachedRaw = null;
let cachedParsed = EMPTY_CART;

function readCartFromStorage() {
  if (typeof window === "undefined") return EMPTY_CART;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || "[]";
    if (raw === cachedRaw) {
      return cachedParsed;
    }
    const parsed = JSON.parse(raw);
    cachedRaw = raw;
    cachedParsed = Array.isArray(parsed) ? parsed : EMPTY_CART;
    return cachedParsed;
  } catch {
    return EMPTY_CART;
  }
}

function writeCartToStorage(items) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(items);
  cachedRaw = serialized;
  cachedParsed = items;
  window.localStorage.setItem(STORAGE_KEY, serialized);
  window.dispatchEvent(new Event(CART_EVENT));
}

function subscribe(callback) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e) => {
    if (!e.key || e.key === STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CART_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CART_EVENT, callback);
  };
}

function getServerSnapshot() {
  return EMPTY_CART;
}

const CartContext = createContext({
  items: EMPTY_CART,
  itemCount: 0,
  reorderNotice: null,
  addItem: () => {},
  addReorderItems: () => {},
  dismissReorderNotice: () => {},
  updateItemQuantity: () => {},
  removeItem: () => {},
  clearCart: () => {},
});

function createCartItemId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Persistent customer cart storing ONLY product configurations and optional
 * saved `designId` references in localStorage.
 *
 * Security rule: NEVER stores or trusts prices, discounts, or totals locally.
 * All pricing is recalculated on the server via `/api/cart/quote` and `/api/orders`.
 */
export function CartProvider({ children }) {
  const items = useSyncExternalStore(subscribe, readCartFromStorage, getServerSnapshot);
  const [reorderNotice, setReorderNotice] = useState(null);

  const addItem = useCallback((newItem) => {
    const current = readCartFromStorage();
    const normalized = {
      cartItemId: createCartItemId(),
      productId: newItem.productId || null,
      slug: newItem.slug,
      productName: newItem.productName || newItem.slug,
      widthMm: Number(newItem.widthMm),
      heightMm: Number(newItem.heightMm),
      material: newItem.material,
      orientation: newItem.orientation,
      quantity: Math.max(1, Math.round(Number(newItem.quantity) || 1)),
      designId: newItem.designId || null,
      designName: newItem.designName || null,
    };

    // Merge identical configuration + same designId instead of duplicating lines
    const existingIndex = current.findIndex(
      (item) =>
        item.slug === normalized.slug &&
        Number(item.widthMm) === normalized.widthMm &&
        Number(item.heightMm) === normalized.heightMm &&
        item.material === normalized.material &&
        item.orientation === normalized.orientation &&
        (item.designId || null) === normalized.designId
    );

    if (existingIndex !== -1) {
      const updated = current.map((item, idx) =>
        idx === existingIndex
          ? { ...item, quantity: Math.min(100000, item.quantity + normalized.quantity) }
          : item
      );
      writeCartToStorage(updated);
      return updated[existingIndex].cartItemId;
    }

    const next = [...current, normalized];
    writeCartToStorage(next);
    return normalized.cartItemId;
  }, []);

  const updateItemQuantity = useCallback((cartItemId, nextQuantity) => {
    const qty = Math.round(Number(nextQuantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000) return;

    const current = readCartFromStorage();
    const next = current.map((item) =>
      item.cartItemId === cartItemId ? { ...item, quantity: qty } : item
    );
    writeCartToStorage(next);
  }, []);

  const removeItem = useCallback((cartItemId) => {
    const current = readCartFromStorage();
    const next = current.filter((item) => item.cartItemId !== cartItemId);
    writeCartToStorage(next);
  }, []);

  const clearCart = useCallback(() => {
    writeCartToStorage(EMPTY_CART);
  }, []);

  /**
   * Idempotently inserts items from a past order so accidental double-clicks
   * for the same `sourceOrderId` never duplicate lines or double quantities.
   */
  const addReorderItems = useCallback((reorderItems = [], sourceOrderId = null, notice = null) => {
    if (!Array.isArray(reorderItems) || reorderItems.length === 0) return;

    const current = readCartFromStorage();
    const preserved = sourceOrderId
      ? current.filter((item) => item.reorderedFromOrderId !== sourceOrderId)
      : current;

    const normalizedAdditions = reorderItems.map((newItem) => ({
      cartItemId: createCartItemId(),
      productId: newItem.productId || null,
      slug: newItem.slug,
      productName: newItem.productName || newItem.slug,
      widthMm: Number(newItem.widthMm),
      heightMm: Number(newItem.heightMm),
      material: newItem.material,
      orientation: newItem.orientation,
      quantity: Math.max(1, Math.round(Number(newItem.quantity) || 1)),
      designId: newItem.designId || null,
      designName: newItem.designName || null,
      reorderedFromOrderId: sourceOrderId || undefined,
    }));

    writeCartToStorage([...preserved, ...normalizedAdditions]);
    setReorderNotice(
      notice && Array.isArray(notice.warnings) && notice.warnings.length > 0 ? notice : null
    );
  }, []);

  const dismissReorderNotice = useCallback(() => {
    setReorderNotice(null);
  }, []);

  const value = useMemo(
    () => ({
      items,
      itemCount: items.length,
      reorderNotice,
      addItem,
      addReorderItems,
      dismissReorderNotice,
      updateItemQuantity,
      removeItem,
      clearCart,
    }),
    [
      items,
      reorderNotice,
      addItem,
      addReorderItems,
      dismissReorderNotice,
      updateItemQuantity,
      removeItem,
      clearCart,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  return useContext(CartContext);
}
