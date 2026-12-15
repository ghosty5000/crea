import type { ReactNode } from "react";
import { Link } from "react-router";
import { UserText } from "./UserText.tsx";

type ShellProps = {
  organization: { name: string; slug: string };
  member: { name: string };
  // The page has its own main action, such as Propose or Approve. A page has one primary, so New event steps down.
  pageHasMainAction?: boolean;
  children: ReactNode;
};

const textControl = "inline-flex h-11 items-center t-sub font-medium";

// The top bar every host page shares, then the page. On a phone the two groups wrap to two rows; nothing hides
// behind a menu.
export function Shell({ organization, member, pageHasMainAction, children }: ShellProps) {
  const home = `/o/${organization.slug}`;
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-gutter py-2 rule-b">
        <div className="flex flex-wrap items-center gap-x-5">
          {/* The team's and the person's names are people's text: each takes its own direction (AGENTS.md, UserText). */}
          <UserText className="t-headline name wrap-anywhere">{organization.name}</UserText>
          <nav aria-label="Main" className="flex items-center gap-x-5">
            <Link to={home} className={textControl}>
              Events
            </Link>
            <Link to={`${home}/events/new`} className={pageHasMainAction ? textControl : `${textControl} rounded-ctl px-4 btn-primary`}>
              New event
            </Link>
          </nav>
        </div>
        <div className="flex flex-wrap items-center gap-x-5">
          <UserText className="t-sub text-label-2 wrap-anywhere">{member.name}</UserText>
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
