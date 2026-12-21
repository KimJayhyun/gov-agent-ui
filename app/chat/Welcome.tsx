import Image from "next/image";
import styles from "../chat.module.css";

type WelcomeProps = {
  appName: string;
  logoPath: string;
};

export function Welcome({ appName, logoPath }: WelcomeProps) {
  return (
    <header className={styles.welcome}>
      <Image
        className={styles.welcomeLogo}
        src={logoPath}
        alt=""
        width={152}
        height={152}
        unoptimized
      />
      <h1>{appName}</h1>
    </header>
  );
}
