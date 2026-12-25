import styles from "../document-panel.module.css";

export function PanelDivider({ width, resize }: { width: number; resize: (value: number) => void }) {
  function adjust(value: number) { resize(Math.min(75, Math.max(35, Math.round(value)))); }

  return (
    <div role="separator" aria-label="문서 너비" aria-orientation="vertical" tabIndex={0}
      aria-valuemin={35} aria-valuemax={75} aria-valuenow={width} className={styles.divider}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const panel = event.currentTarget.parentElement!;
        const left = panel.previousElementSibling!.getBoundingClientRect().left;
        const right = panel.getBoundingClientRect().right;
        adjust(100 * (right - event.clientX) / (right - left));
      }}
      onDoubleClick={() => resize(60)}
      onKeyDown={event => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          adjust(width + (event.key === "ArrowLeft" ? 5 : -5));
        }
      }} />
  );
}
