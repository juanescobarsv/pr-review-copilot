import type { ReactNode } from "react";

/** Page title row: one h1 per page, a muted meta line, optional badges and actions on the right. */
export function PageHeader({
  title,
  meta,
  badge,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-stat font-semibold tracking-tight">{title}</h1>
        {meta ? <p className="text-sm text-fg-2">{meta}</p> : null}
        {badge}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Page body container shared by every route: 24 px gutters from `md`, 16 px on phones. */
export function PageBody({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <main id={id} className="flex w-full max-w-[1280px] flex-col gap-4 px-4 py-5 md:px-6 md:py-6">
      {children}
    </main>
  );
}
