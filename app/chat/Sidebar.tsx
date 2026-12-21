import type { KeyboardEvent, Ref } from "react";
import type { Conversation } from "../../lib/chat-history";
import styles from "../chat.module.css";

const emptyHistoryMessages = {
  loading: "대화 목록을 불러오는 중입니다.",
  ready: "저장된 대화가 없습니다.",
  error: "대화 목록을 불러오지 못했습니다.",
};

type SidebarProps = {
  sidebarHistory: Conversation[];
  activeId: string | null;
  historyStatus: "loading" | "ready" | "error";
  desktopSidebarOpen: boolean;
  mobileSidebarOpen: boolean;
  sidebarOpen: boolean;
  compact: boolean;
  sidebarToggle: Ref<HTMLButtonElement>;
  onToggle: () => void;
  onClose: () => void;
  openConversation: (id: string | null) => void;
};

export function Sidebar({
  sidebarHistory,
  activeId,
  historyStatus,
  desktopSidebarOpen,
  mobileSidebarOpen,
  sidebarOpen,
  compact,
  sidebarToggle,
  onToggle,
  onClose,
  openConversation,
}: SidebarProps) {
  function handleSidebarKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && sidebarOpen) {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <>
      <aside
        className={styles.sidebar}
        data-desktop-open={desktopSidebarOpen}
        onKeyDown={handleSidebarKey}
      >
        <div className={styles.sidebarBar}>
          <button
            ref={sidebarToggle}
            type="button"
            className={styles.sidebarToggle}
            aria-label="대화 목록"
            aria-expanded={sidebarOpen}
            aria-controls="chat-sidebar"
            title={sidebarOpen ? "대화 목록 닫기" : "대화 목록 열기"}
            onClick={onToggle}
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
          data-mobile-open={mobileSidebarOpen}
          hidden={!sidebarOpen}
        >
          <h2 className={styles.sidebarTitle}>대화 목록</h2>
          <nav className={styles.historyPanel} aria-label="저장된 대화">
            {sidebarHistory.length > 0 ? (
              <ul className={styles.historyList}>
                {sidebarHistory.map(({ id, entries }) => {
                  const title = entries[0].text.replace(/\s+/g, " ");
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className={styles.historyItem}
                        title={title}
                        aria-current={id === activeId ? "true" : undefined}
                        onClick={() => openConversation(id)}
                      >
                        {title}
                      </button>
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
        </div>
      </aside>

      {compact && sidebarOpen && (
        <div
          className={styles.sidebarBackdrop}
          aria-hidden="true"
          onClick={onClose}
        />
      )}
    </>
  );
}
