import Link from "next/link";
import { FeedbackForm } from "./FeedbackForm";
import styles from "./feedback.module.css";

export const metadata = { title: "의견 제출" };

export default function FeedbackPage() {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <Link href="/" className={styles.back}>← 채팅으로 돌아가기</Link>
        <section className={styles.card}>
          <FeedbackForm />
        </section>
      </div>
    </main>
  );
}
