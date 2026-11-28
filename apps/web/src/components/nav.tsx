import Link from "next/link";

export const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/playground", label: "Playground" },
  { href: "/evals", label: "Evals" },
] as const;

export function Nav() {
  return (
    <header className="border-b border-neutral-200 dark:border-neutral-800">
      <nav
        aria-label="Main"
        className="mx-auto flex max-w-5xl items-center gap-6 px-6 py-3 text-sm"
      >
        <Link href="/" className="font-semibold tracking-tight">
          PR Review Copilot
        </Link>
        <ul className="flex gap-4 text-neutral-600 dark:text-neutral-400">
          {NAV_LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="hover:underline">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
