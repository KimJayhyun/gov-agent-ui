import type { DocumentVersion } from "../lib/chat-history";
import { MarkdownBody } from "./document/MarkdownBody";
import { PanelDivider } from "./document/PanelDivider";
import { useEffect, useState } from "react";
import type { DocumentView } from "./use-documents";
import styles from "./document-panel.module.css";

function title(text: string, index: number) {
  return text.match(/^#{1,6}[ \t]+(.+)$/m)?.[1].trim() || `문서 ${index + 1}`;
}

type PanelProps = {
  view: DocumentView;
  onChange: (change: Partial<Pick<DocumentView, "selected" | "open" | "version">>) => void;
  busy: boolean;
  width: number;
  resize: (value: number) => void;
  onEditing: (editing: boolean) => void;
  onSave: (doc: DocumentVersion, change: string | number) => Promise<void>;
  onChat: () => void;
};

export function DocumentPanel({ view, onChange, busy, width, resize, onEditing, onSave, onChat }: PanelProps) {
  const [edit, setEdit] = useState<{ base: DocumentVersion; text: string }>();
  const version = view.version;
  const setVersion = (version?: number) => onChange({ version });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const latest = view.versions.at(-1);
  const selected = view.streaming ? undefined : view.versions.find(doc => doc.version === version) ?? latest;
  const past = selected !== latest && !view.streaming;
  const text = edit?.text ?? selected?.text ?? view.documents.get(view.selected) ?? "";
  const name = title(text, [...view.documents.keys()].indexOf(view.selected));

  useEffect(() => {
    if (!edit || edit.text === edit.base.text) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edit]);

  useEffect(() => {
    if (!message || edit) return;
    const timer = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(timer);
  }, [message, edit]);

  function cancel() {
    if (saving || (edit && edit.text !== edit.base.text && !window.confirm("저장하지 않은 편집 내용을 버릴까요?"))) return false;
    setEdit(undefined);
    onEditing(false);
    setMessage("");
    return true;
  }

  async function save() {
    const base = edit?.base ?? latest;
    if (!base || saving || busy) return;
    setSaving(true);
    try {
      await onSave(base, past && selected ? selected.version : text);
      setVersion(undefined);
      setEdit(undefined);
      if (edit) onEditing(false);
      setMessage(past ? "이전 내용을 새 버전으로 복원했습니다." : "저장했습니다.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 76) + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className={styles.documentPanel} aria-label="문서 미리보기"
      onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          if (edit) cancel();
          else if (!saving) onChange({ open: false });
        }
      }}>
      <PanelDivider width={width} resize={resize} />
      <header className={styles.documentBar}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6" />
        </svg>
        {view.documents.size > 1 ? (
          <select aria-label="문서 선택" disabled={!!edit || saving} value={view.selected}
            onChange={event => { setMessage(""); onChange({ selected: event.target.value }); }}>
            {[...view.documents].map(([id, body], index) => <option key={id} value={id}>{title(body, index)}</option>)}
          </select>
        ) : <strong>{name}</strong>}
        <button type="button" aria-label="문서 닫기" disabled={saving} onClick={() => { if (cancel()) onChange({ open: false }); }}>
          <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M4 4l12 12M4 16L16 4" />
          </svg>
        </button>
      </header>
      <div className={styles.tools}>
        {edit ? <span>Markdown 편집</span> : view.streaming ? <span>작성 중…</span> : (
          <select aria-label="버전 기록" value={selected?.version} disabled={saving || busy}
            onChange={event => { setVersion(Number(event.target.value) === latest?.version ? undefined : Number(event.target.value)); setMessage(""); }}>
            {view.versions.slice().reverse().map(doc => (
              <option value={doc.version} key={doc.version}>
                v{doc.version} · {doc.source === "agent" ? "CLABI" : doc.source === "restore" ? "복원" : "직접 편집"}
                {doc === latest ? " (최신)" : ""} · {new Date(doc.createdAt).toLocaleString("ko-KR")}
              </option>
            ))}
          </select>
        )}
        <button onClick={async () => {
          try { await navigator.clipboard.writeText(text); setMessage("Markdown을 복사했습니다."); }
          catch { setMessage("복사 권한을 확인해 주세요."); }
        }}>복사</button>
        <button onClick={download} title="Markdown 다운로드">다운로드</button>
        {edit ? <>
          <button disabled={saving} onClick={cancel}>취소</button>
          <button className={styles.primary} disabled={saving || !text.trim()} onClick={save}>{saving ? "저장 중…" : "저장"}</button>
        </> : past ? (
          <button className={styles.primary} disabled={busy || saving} onClick={save}>이 버전 복원</button>
        ) : latest && !view.streaming && <>
          <button disabled={busy} onClick={() => { setEdit({ base: latest, text }); onEditing(true); setMessage(""); }}>편집</button>
          <button disabled={busy} className={styles.mobileChat} onClick={onChat}>채팅으로</button>
        </>}
      </div>
      {message && <div role="status" className={styles.notice}>{message}</div>}
      <div className={styles.documentScroll} key={JSON.stringify([view.selected, selected?.version])} tabIndex={edit ? -1 : 0}>
        {edit ? <textarea className={styles.editor} aria-label="Markdown 원문" autoFocus value={edit.text}
          readOnly={saving} onChange={event => { setEdit({ ...edit, text: event.target.value }); setMessage(""); }}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === "s") {
              event.preventDefault();
              if (text.trim()) void save();
            }
          }} /> : <MarkdownBody text={text} />}
      </div>
    </section>
  );
}
