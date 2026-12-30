import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import type { Conversation } from "../../lib/chat-history";
import type { SidebarControls } from "./useSidebar";
import styles from "../chat.module.css";

const emptyHistoryMessages = {
  loading: "대화 목록을 불러오는 중입니다.",
  choice: "채팅 화면에서 대화 기록 저장 여부를 선택해 주세요.",
  ready: "저장된 대화가 없습니다.",
  error: "대화 목록을 불러오지 못했습니다.",
};

type SidebarProps = {
  preserveChat: boolean;
  sidebarHistory: Conversation[];
  activeId: string | null;
  historyStatus: keyof typeof emptyHistoryMessages;
  clearing: boolean;
  onDelete: (ids: string[]) => Promise<boolean>;
  onRevoke?: () => void;
  sidebar: SidebarControls;
  openConversation: (id: string | null) => void;
};

export function Sidebar({
  preserveChat,
  sidebarHistory,
  activeId,
  historyStatus,
  clearing,
  onDelete,
  onRevoke,
  sidebar: { desktopOpen, mobileOpen, isOpen, isOverlayOpen, toggleRef, toggle, close },
  openConversation,
}: SidebarProps) {
  const [menuId, setMenuId] = useState<string>();
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const selectedIds = sidebarHistory.filter(item => selection?.has(item.id)).map(item => item.id);
  const allSelected = selectedIds.length === sidebarHistory.length;

  async function deleteSelected() {
    if (await onDelete(selectedIds)) setSelection(null);
  }

  function handleSidebarKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      if (selection) setSelection(null);
      else if (menuId) setMenuId(undefined);
      else close();
    }
  }

  return (
    <>
      <aside
        className={styles.sidebar}
        data-desktop-open={desktopOpen}
        onKeyDown={handleSidebarKey}
      >
        <div className={styles.sidebarBar}>
          <button
            ref={toggleRef}
            type="button"
            className={styles.sidebarToggle}
            aria-label="대화 목록"
            aria-expanded={isOpen}
            aria-controls="chat-sidebar"
            title={isOpen ? "대화 목록 닫기" : "대화 목록 열기"}
            onClick={toggle}
          >
            <span className={styles.sidebarIcon} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.newChat}
            aria-label="새 대화"
            title="새 대화"
            onClick={() => openConversation(null)}
          >
            <span className={styles.plus} aria-hidden="true" />
            <span className={styles.newChatLabel}>새 대화</span>
          </button>
        </div>
        <div
          id="chat-sidebar"
          className={styles.sidebarContent}
          data-mobile-open={mobileOpen}
          hidden={!isOpen}
        >
          <div className={styles.historyToolbar}>
            {selection ? (
              <>
                <label>
                  <input type="checkbox" checked={allSelected} disabled={clearing}
                    ref={node => { if (node) node.indeterminate = selectedIds.length > 0 && !allSelected; }}
                    onChange={() => setSelection(new Set(allSelected ? [] : sidebarHistory.map(item => item.id)))} />
                  전체 선택
                </label>
                <button type="button" disabled={clearing} onClick={() => setSelection(null)}>취소</button>
              </>
            ) : (
              <>
                <h2 className={styles.sidebarTitle}>대화 목록</h2>
                {historyStatus === "ready" && sidebarHistory.length > 0 && (
                  <button type="button" disabled={clearing} onClick={() => setSelection(new Set())}>선택</button>
                )}
              </>
            )}
          </div>
          <nav className={styles.historyPanel} aria-label="저장된 대화">
            {sidebarHistory.length > 0 ? (
              <ul className={styles.historyList}>
                {sidebarHistory.map(({ id, entries }) => {
                  const title = entries[0].text.replace(/\s+/g, " ");
                  if (selection) {
                    return (
                      <li key={id}>
                        <label className={styles.selectRow} title={title}>
                          <input type="checkbox" disabled={clearing} checked={selection.has(id)}
                            onChange={event => {
                              const next = new Set(selection);
                              if (event.target.checked) next.add(id);
                              else next.delete(id);
                              setSelection(next);
                            }} />
                          <span>{title}</span>
                        </label>
                      </li>
                    );
                  }
                  return (
                    <li key={id} className={styles.historyRow}>
                      <button
                        type="button"
                        className={styles.historyItem}
                        title={title}
                        aria-current={id === activeId ? "true" : undefined}
                        onClick={() => openConversation(id)}
                      >
                        {title}
                      </button>
                      <div className={styles.historyActions} onBlur={event => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setMenuId(undefined);
                      }}>
                        <button type="button" aria-label={`${title} 메뉴`} aria-expanded={menuId === id}
                          disabled={clearing} onClick={() => setMenuId(menuId === id ? undefined : id)}>⋯</button>
                        {menuId === id && (
                          <button type="button" className={styles.deleteItem} onClick={() => {
                            setMenuId(undefined);
                            void onDelete([id]);
                          }}>삭제</button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles.emptyHistory}>
                {emptyHistoryMessages[historyStatus]}
              </p>
            )}
          </nav>
          {!selection && (
            <Link
              className={styles.requestLink}
              href="/requests"
              target={preserveChat ? "_blank" : undefined}
              rel="noopener"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="5" width="20" height="14" rx="3" />
                <path d="m3 7 9 6 9-6" />
              </svg>
              요청 보내기{preserveChat && " (새 탭)"}
            </Link>
          )}
          {!selection && onRevoke && (
            <button className={styles.revokeConsent} type="button" disabled={clearing} onClick={onRevoke}>
              쿠키 저장 동의 철회
            </button>
          )}
          {selection && (
            <button type="button" className={styles.deleteSelected} disabled={clearing || !selectedIds.length}
              onClick={deleteSelected}>
              {clearing ? "삭제 중…" : `${selectedIds.length}개 대화 삭제`}
            </button>
          )}
        </div>
      </aside>

      {isOverlayOpen && (
        <div
          className={styles.sidebarBackdrop}
          aria-hidden="true"
          onClick={close}
        />
      )}
    </>
  );
}
