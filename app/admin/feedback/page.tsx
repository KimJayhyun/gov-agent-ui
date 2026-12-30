import Link from "next/link";
import { feedbackLabels } from "../../../lib/feedback/contract";
import { adminConfigured, isAdmin } from "../../../lib/feedback/server/admin";
import { listUserFeedback } from "../../../lib/feedback/server/repository";
import { LoginForm, LogoutForm, StatusForm } from "./Forms";
import styles from "./admin.module.css";

export const metadata = { title: "사용자 의견 관리", robots: { index: false } };

export default async function AdminFeedback({ searchParams }: PageProps<"/admin/feedback">) {
  const authorized = await isAdmin();
  const { older, newer } = await searchParams;
  const value = older ?? newer;
  const id = typeof value === "string" ? Number(value) : NaN;
  const direction = older !== undefined ? "older" : "newer";

  return (
    <main className={styles.page}>
      <header>
        <h1>사용자 의견 관리</h1>
        {authorized && <LogoutForm />}
      </header>
      {!adminConfigured() ? (
        <p>서버에 관리자 비밀번호가 설정되지 않았습니다.</p>
      ) : authorized ? (
        <FeedbackList direction={direction} id={id} />
      ) : <LoginForm />}
    </main>
  );
}

function FeedbackList({ direction, id }: { direction: "older" | "newer"; id: number }) {
  const cursor = Number.isSafeInteger(id) && id > 0 ? { direction, id } : undefined;
  const { feedback, newerThan, olderThan } = listUserFeedback(cursor);
  return (
    <>
      <p>최근 접수순 · 한국 시간</p>
      {feedback.length === 0 && <p>표시할 의견이 없습니다.</p>}
      {feedback.map(({ id, category, createdAt, statusChangedAt, content, status }) => (
        <article key={id}>
          <header>
            <strong>#{id} · {category}</strong>
            <span data-status={status}>{feedbackLabels[status]}</span>
          </header>
          <small>접수 {createdAt}{statusChangedAt && ` · 마지막 상태 변경 ${statusChangedAt}`}</small>
          <p>{content}</p>
          <StatusForm key={status} id={id} status={status} />
        </article>
      ))}
      <nav aria-label="의견 목록 이동">
        {newerThan && <Link href={`?newer=${newerThan}`}>← 이전</Link>}
        {cursor && <Link href="/admin/feedback">최신 목록</Link>}
        {olderThan && <Link href={`?older=${olderThan}`}>다음 →</Link>}
      </nav>
    </>
  );
}
