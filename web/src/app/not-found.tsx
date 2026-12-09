import Link from "next/link";
export default function NotFound() {
  return (
    <div className="shell mt-24 text-center">
      <p className="eyebrow">404</p>
      <h1 className="mt-2 text-3xl font-semibold">Nothing here.</h1>
      <p className="mt-2 text-fg-2">If you followed a receipt link, check that it is complete. <Link href="/">Go home</Link>.</p>
    </div>
  );
}
