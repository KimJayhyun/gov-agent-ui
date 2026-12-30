import Link from "next/link";
import { feedbackLabels } from "../../../lib/feedback-contract";
import { adminConfigured, isAdmin } from "../../../lib/server/feedback-admin";
import { listUserFeedback, pageSize } from "../../../lib/server/feedback";
import { LoginForm, LogoutForm, StatusForm } from "./Forms";
import styles from "./admin.module.css";

export const metadata = { title: "사용자 의견 관리", robots: { index: false } };

export default async function AdminFeedback({ searchParams }: PageProps<"/admin/feedback">) {
  const authorized = await isAdmin();
  const number = Number((await searchParams).page);
  const page = Number.isInteger(number) && number > 0 && Number.isSafeInteger(number * pageSize) ? number : 1;

  return (
    <main className={styles.page}>
      <header>
        <h1>사용자 의견 관리</h1>
        {authorized && <LogoutForm />}
      </header>
      {!adminConfigured() ? (
        <p>서버에 관리자 비밀번호가 설정되지 않았습니다.</p>
      ) : authorized ? (
        <FeedbackList page={page} />
      ) : <LoginForm />}
    </main>
  );
}

function FeedbackList({ page }: { page: number }) {
  const { feedback, hasNext } = listUserFeedback(page);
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
      <nav>
        {page > 1 && <Link href={`?page=${page - 1}`}>← 이전</Link>}
        {page} 페이지
        {hasNext && <Link href={`?page=${page + 1}`}>다음 →</Link>}
      </nav>
    </>
  );
}
