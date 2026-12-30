"use client";

import React, { useRef, useCallback, useState, useEffect } from "react";
import { CHAT_MIN_W, CHAT_MIN_H, useChatStore } from "@multica/core/chat";
import { CHAT_WINDOW_INSET } from "./use-chat-window-anchor";

export type DragDir = "left" | "right" | "top" | "corner" | "top-right";

const MAX_RATIO = 0.9;
const FALLBACK_MAX_W = 800;
const FALLBACK_MAX_H = 700;

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

type Bounds = { maxW: number; maxH: number };

function renderedSize(
  { maxW, maxH }: Bounds,
  { chatWidth, chatHeight, isExpanded }: { chatWidth: number; chatHeight: number; isExpanded: boolean },
) {
  const w = isExpanded ? maxW : clamp(chatWidth, CHAT_MIN_W, maxW);
  const h = isExpanded ? maxH : clamp(chatHeight, CHAT_MIN_H, maxH);
  return `${w}x${h}${w >= maxW && h >= maxH ? ":max" : ""}`;
}

export function useChatResize(
  windowRef: React.RefObject<HTMLDivElement | null>,
) {
  const chatWidth = useChatStore((s) => s.chatWidth);
  const chatHeight = useChatStore((s) => s.chatHeight);
  const isExpanded = useChatStore((s) => s.isExpanded);
  const setChatSize = useChatStore((s) => s.setChatSize);
  const setExpanded = useChatStore((s) => s.setExpanded);

  // ── Container bounds via ResizeObserver ────────────────────────────────
  const boundsRef = useRef<Bounds>({ maxW: FALLBACK_MAX_W, maxH: FALLBACK_MAX_H });
  const [boundsReady, setBoundsReady] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragDir, setDragDir] = useState<DragDir | null>(null);
  const [dragRight, setDragRight] = useState<number | null>(null);
  const [, setRevision] = useState(0);

  useEffect(() => {
    const el = windowRef.current;
    const parent = el?.parentElement;
    if (!parent) return;

    const update = () => {
      const maxW = Math.floor(parent.clientWidth * MAX_RATIO);
      const maxH = Math.floor(parent.clientHeight * MAX_RATIO);
      // Only trigger a re-render if the bounds actually changed. Without this
      // guard, any spurious ResizeObserver notification (including sub-pixel
      // layout jitter during mount) schedules a setState that feeds back into
      // the observer, producing "Maximum update depth exceeded".
      const prev = boundsRef.current;
      if (prev.maxW === maxW && prev.maxH === maxH) return;
      boundsRef.current = { maxW, maxH };
      // The window stays mounted while closed and its container resizes on
      // every frame of a nav panel toggle; re-render only when the size the
      // bounds clamp to changes, not for every new bound.
      const state = useChatStore.getState();
      if (renderedSize(prev, state) === renderedSize(boundsRef.current, state)) return;
      setRevision((r) => r + 1);
    };

    // Measure immediately (parent is already in DOM at this point)
    update();
    setBoundsReady(true);

    const ro = new ResizeObserver(update);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [windowRef]);

  // ── Derive rendered size ──────────────────────────────────────────────
  const { maxW, maxH } = boundsRef.current;

  const renderWidth = isExpanded ? maxW : clamp(chatWidth, CHAT_MIN_W, maxW);
  const renderHeight = isExpanded ? maxH : clamp(chatHeight, CHAT_MIN_H, maxH);

  // ── Expand / Restore ──────────────────────────────────────────────────
  const isAtMax = renderWidth >= maxW && renderHeight >= maxH;

  const toggleExpand = useCallback(() => {
    if (isExpanded || isAtMax) {
      setChatSize(CHAT_MIN_W, CHAT_MIN_H);
    } else {
      setExpanded(true);
    }
  }, [isExpanded, isAtMax, setChatSize, setExpanded]);

  // ── Drag ──────────────────────────────────────────────────────────────
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startRight: number;
    dir: DragDir;
  } | null>(null);
  const endDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => endDragRef.current?.(), []);

  const startDrag = useCallback(
    (e: React.PointerEvent, dir: DragDir, startRight = CHAT_WINDOW_INSET) => {
      e.preventDefault();
      endDragRef.current?.();
      const target = e.currentTarget as HTMLElement | null;
      try {
        target?.setPointerCapture?.(e.pointerId);
      } catch {
        // Synthetic or already-ended pointers cannot be captured.
      }

      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startW: renderWidth,
        startH: renderHeight,
        startRight,
        dir,
      };
      setIsDragging(true);
      setDragDir(dir);
      setDragRight(dir === "right" || dir === "top-right" ? startRight : null);

      const onPointerMove = (ev: PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;

        const { maxW: mw, maxH: mh } = boundsRef.current;
        const isRightDrag = d.dir === "right" || d.dir === "top-right";

        let nextW = d.startW;
        if (d.dir === "left" || d.dir === "corner") {
          nextW = clamp(d.startW - (ev.clientX - d.startX), CHAT_MIN_W, mw);
        } else if (isRightDrag) {
          const maxRightW = Math.min(mw, d.startW + d.startRight - CHAT_WINDOW_INSET);
          nextW = clamp(d.startW + (ev.clientX - d.startX), CHAT_MIN_W, Math.max(CHAT_MIN_W, maxRightW));
          setDragRight(Math.max(CHAT_WINDOW_INSET, d.startRight - (nextW - d.startW)));
        }

        const rawH =
          d.dir === "top" || d.dir === "corner" || d.dir === "top-right"
            ? d.startH - (ev.clientY - d.startY)
            : d.startH;

        setChatSize(nextW, clamp(rawH, CHAT_MIN_H, mh));
      };

      const endDrag = () => {
        dragRef.current = null;
        endDragRef.current = null;
        setIsDragging(false);
        setDragDir(null);
        setDragRight(null);
        document.removeEventListener("pointermove", onPointerMove);
        document.removeEventListener("pointerup", endDrag);
        document.removeEventListener("pointercancel", endDrag);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      endDragRef.current = endDrag;
      document.addEventListener("pointermove", onPointerMove);
      document.addEventListener("pointerup", endDrag);
      document.addEventListener("pointercancel", endDrag);

      const cursorMap: Record<DragDir, string> = {
        left: "col-resize",
        right: "col-resize",
        top: "row-resize",
        corner: "nw-resize",
        "top-right": "ne-resize",
      };
      document.body.style.cursor = cursorMap[dir];
      document.body.style.userSelect = "none";
    },
    [renderWidth, renderHeight, setChatSize],
  );

  return {
    renderWidth,
    renderHeight,
    isAtMax,
    boundsReady,
    isDragging,
    dragDir,
    dragRight,
    toggleExpand,
    startDrag,
  };
}
