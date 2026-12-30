import Link from "next/link";
import { RequestForm } from "./RequestForm";
import styles from "./requests.module.css";

export const metadata = { title: "요청 보내기" };

export default function RequestsPage() {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <Link href="/" className={styles.back}>← 채팅으로 돌아가기</Link>
        <section className={styles.card}>
          <RequestForm />
        </section>
      </div>
    </main>
  );
}
