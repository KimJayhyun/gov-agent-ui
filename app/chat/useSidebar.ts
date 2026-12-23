import { useRef, useState, useSyncExternalStore } from "react";

const compactLayout = "(max-width: 48rem)";

function subscribeToLayout(listener: () => void) {
  const query = window.matchMedia(compactLayout);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function isCompactLayout() {
  return window.matchMedia(compactLayout).matches;
}

function getServerLayout() {
  return false;
}

export function useSidebar() {
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const compact = useSyncExternalStore(
    subscribeToLayout,
    isCompactLayout,
    getServerLayout,
  );

  const isOpen = compact ? mobileOpen : desktopOpen;
  const setOpen = compact ? setMobileOpen : setDesktopOpen;

  function toggle() {
    setOpen((open) => !open);
  }

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  return {
    compact,
    desktopOpen,
    mobileOpen,
    isOpen,
    isOverlayOpen: compact && mobileOpen,
    toggleRef,
    toggle,
    close,
  };
}

export type SidebarControls = ReturnType<typeof useSidebar>;
