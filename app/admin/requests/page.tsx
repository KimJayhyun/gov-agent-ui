import Link from "next/link";
import { adminConfigured, isAdmin } from "../../../lib/server/request-admin";
import { listUserRequests, pageSize } from "../../../lib/server/requests";
import { logout } from "./actions";
import { LoginForm, StatusForm } from "./Forms";
import styles from "./admin.module.css";

export const metadata = { title: "사용자 요청 관리", robots: { index: false } };

export default async function AdminRequests({ searchParams }: PageProps<"/admin/requests">) {
  const authorized = await isAdmin();
  const number = Number((await searchParams).page);
  const page = Number.isInteger(number) && number > 0 && Number.isSafeInteger(number * pageSize) ? number : 1;

  return (
    <main className={styles.page}>
      <header>
        <h1>사용자 요청 관리</h1>
        {authorized && <form action={logout}><button>로그아웃</button></form>}
      </header>
      {!adminConfigured() ? (
        <p>서버에 관리자 비밀번호가 설정되지 않았습니다.</p>
      ) : authorized ? (
        <RequestList page={page} />
      ) : <LoginForm />}
    </main>
  );
}

function RequestList({ page }: { page: number }) {
  const { requests, hasNext } = listUserRequests(page);
  return (
    <>
      <p>최근 접수순 · 한국 시간</p>
      {requests.length === 0 && <p>표시할 요청이 없습니다.</p>}
      {requests.map(({ id, category, createdAt, content, status }) => (
        <article key={id}>
          <header>
            <strong>#{id} · {category}</strong>
            <span data-status={status}>{status}</span>
          </header>
          <small>{createdAt}</small>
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
