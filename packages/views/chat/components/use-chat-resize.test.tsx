import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatStore, registerChatStore, useChatStore } from "@multica/core/chat";
import { useChatResize } from "./use-chat-resize";

const memory = new Map<string, string>();
registerChatStore(
  createChatStore({
    storage: {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    },
  }),
);

const observers: Array<() => void> = [];
const parentSize = { width: 1200, height: 900 };
let renders = 0;

function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  const { renderWidth, renderHeight, isDragging, dragDir, dragRight, startDrag } = useChatResize(ref);
  renders += 1;
  return (
    <div data-testid="parent">
      <div
        ref={ref}
        data-testid="window"
        data-width={renderWidth}
        data-height={renderHeight}
        data-dragging={String(isDragging)}
        data-drag-dir={dragDir ?? ""}
        data-drag-right={dragRight ?? ""}
      >
        <button
          type="button"
          data-testid="right-handle"
          onPointerDown={(e) => startDrag(e, "right", 280)}
        />
        <button
          type="button"
          data-testid="top-right-handle"
          onPointerDown={(e) => startDrag(e, "top-right", 280)}
        />
      </div>
    </div>
  );
}

function resizeParent(width: number) {
  parentSize.width = width;
  act(() => {
    for (const fire of observers) fire();
  });
}

beforeEach(() => {
  observers.length = 0;
  parentSize.width = 1200;
  parentSize.height = 900;
  renders = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => parentSize.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => parentSize.height);
  useChatStore.setState({ chatWidth: 380, chatHeight: 600, isExpanded: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useChatResize", () => {
  it("does not re-render while the container resizes around a window that fits", () => {
    render(<Harness />);
    const settled = renders;

    resizeParent(1000);
    resizeParent(800);

    expect(renders).toBe(settled);
    expect(screen.getByTestId("window")).toHaveAttribute("data-width", "380");
  });

  it("re-renders once the container clamps the window", () => {
    render(<Harness />);

    resizeParent(400);

    expect(screen.getByTestId("window")).toHaveAttribute("data-width", "360");
  });

  it("follows the container while expanded", () => {
    useChatStore.setState({ isExpanded: true });
    render(<Harness />);
    expect(screen.getByTestId("window")).toHaveAttribute("data-width", "1080");

    resizeParent(1000);

    expect(screen.getByTestId("window")).toHaveAttribute("data-width", "900");
  });

  it("resizes from the right edge while shifting dragRight and clamping to CHAT_WINDOW_INSET", () => {
    const view = render(<Harness />);
    resizeParent(1200);

    const win = view.getByTestId("window");
    const initialWidth = Number(win.getAttribute("data-width"));

    fireEvent.pointerDown(view.getByTestId("right-handle"), { clientX: 600, clientY: 500, pointerId: 1 });
    expect(win).toHaveAttribute("data-dragging", "true");
    expect(win).toHaveAttribute("data-drag-dir", "right");
    expect(win).toHaveAttribute("data-drag-right", "280");

    // Drag right by 100px: width grows by 100, right inset shrinks by 100 (280 -> 180).
    fireEvent.pointerMove(document, { clientX: 700, clientY: 500 });
    expect(Number(win.getAttribute("data-width"))).toBe(initialWidth + 100);
    expect(win).toHaveAttribute("data-drag-right", "180");

    // Drag far past the right edge: right inset clamps at CHAT_WINDOW_INSET (8), max delta = 272.
    fireEvent.pointerMove(document, { clientX: 1200, clientY: 500 });
    expect(win).toHaveAttribute("data-drag-right", "8");
    expect(Number(win.getAttribute("data-width"))).toBe(initialWidth + 272);

    fireEvent.pointerUp(document, { clientX: 1200, clientY: 500 });
    expect(win).toHaveAttribute("data-dragging", "false");
    expect(win).toHaveAttribute("data-drag-dir", "");
    expect(win).toHaveAttribute("data-drag-right", "");
  });

  it("clears drag state on pointercancel and on unmount mid-drag", () => {
    const view = render(<Harness />);
    resizeParent(1200);

    const win = view.getByTestId("window");
    fireEvent.pointerDown(view.getByTestId("top-right-handle"), { clientX: 600, clientY: 500, pointerId: 2 });
    expect(win).toHaveAttribute("data-dragging", "true");
    expect(document.body.style.userSelect).toBe("none");

    fireEvent.pointerCancel(document);
    expect(win).toHaveAttribute("data-dragging", "false");
    expect(document.body.style.userSelect).toBe("");

    // Start another drag and unmount without pointerup — body styles and listeners must clean up.
    fireEvent.pointerDown(view.getByTestId("right-handle"), { clientX: 600, clientY: 500, pointerId: 3 });
    expect(document.body.style.userSelect).toBe("none");
    view.unmount();
    expect(document.body.style.userSelect).toBe("");
    expect(document.body.style.cursor).toBe("");
  });
});
