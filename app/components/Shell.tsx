import type { ReactNode } from "react";
import { Link } from "react-router";

export type ShellProps = {
  organization: { name: string; slug: string };
  member: { name: string };
  children: ReactNode;
};

const textControl = "inline-flex h-11 items-center t-sub font-medium";

// The top bar every host page shares, then the page. On a phone the two groups wrap to two rows; nothing hides
// behind a menu.
export function Shell({ organization, member, children }: ShellProps) {
  const home = `/o/${organization.slug}`;
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-gutter py-2 rule-b">
        <div className="flex flex-wrap items-center gap-x-5">
          <span className="t-headline name">{organization.name}</span>
          <nav aria-label="Main" className="flex items-center gap-x-5">
            <Link to={home} className={textControl}>
              Events
            </Link>
            <Link to={`${home}/events/new`} className={`${textControl} rounded-ctl px-4 btn-primary`}>
              New event
            </Link>
          </nav>
        </div>
        <div className="flex flex-wrap items-center gap-x-5">
          <span className="t-sub text-label-2">{member.name}</span>
          <form method="post" action="/sign-out">
            <button type="submit" className={textControl}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="px-gutter py-8">{children}</main>
    </>
  );
}
