import Image from "next/image";
import Link from "next/link";

export function StoreLogo() {
  return (
    <Link className="brand" href="/" aria-label="Kitchen Cafe & Resto home">
      <Image
        src="/logo.png"
        width={626}
        height={626}
        sizes="(max-width: 530px) 80px, 100px"
        alt=""
      />
    </Link>
  );
}
