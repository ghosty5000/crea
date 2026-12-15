// Text a person typed, such as an event's title or a team's name, shown as plain text. dir="auto" lets the browser
// set each piece's direction from its own first strong letter, so an Arabic or Hebrew title reads right to left inside
// a left-to-right page, and a Latin title beside it is not reordered (R17, "m1-18-any-text" in PLAN-m1.md).
// React escapes the text, so markup in it is shown as written and never runs.
type UserTextProps = {
  // The element to draw. A heading or paragraph carries dir="auto" itself, so a whole block takes its own direction.
  as?: "span" | "p" | "h1" | "h2" | "div";
  className?: string;
  // Only a string: what a person typed, never markup made by the page.
  children: string;
};

export function UserText({ as: Tag = "span", className, children }: UserTextProps) {
  return (
    <Tag dir="auto" className={className}>
      {children}
    </Tag>
  );
}
