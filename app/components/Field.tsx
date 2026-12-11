// One labelled field of a form: the label above, the control, and under it one line that says what is wrong and how
// to fix it. The structure is shadcn/ui's Field with Label (https://ui.shadcn.com/docs/components/field, MIT), as
// docs/ui.md's worked example writes it out, in Crea Blue: no code of shadcn's is copied here.
//
// The control is passed in, so an input, a select and a text area share one layout. The page gives the control the
// field's `id`, and `describedBy(id, error)` as its aria-describedby, so a screen reader reads the message with the
// field it belongs to. The message is role="alert": a browser that draws it after a submit reads it out.
import type { ReactNode } from "react";

type FieldProps = {
  // The control's id. The label points at it, and the message's id is made from it.
  id: string;
  label: string;
  // Said after the label in the same grey, for a field a person may leave empty.
  optional?: boolean;
  error?: string;
  children: ReactNode;
};

export const errorId = (id: string) => `${id}-error`;
// The aria-describedby of a field's control: its message while it has one.
export const describedBy = (id: string, error: string | undefined) => (error ? errorId(id) : undefined);

// What every text control of a form shares (DESIGN.md "Controls"): 44 px tall at least, body text, no box, and the
// `line-field` underline, which passes 3 : 1 against the page. A field with a message is underlined in red, and the
// message says why, so colour is never the only sign. Focus is app.css's ring.
export const control = (error: string | undefined) => `w-full min-h-11 t-body text-label border-b ${error ? "border-red" : "border-line-field"}`;

export function Field({ id, label, optional, error, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="t-foot text-label-2">
        {label}
        {optional ? " (optional)" : null}
      </label>
      {children}
      {error ? (
        <p id={errorId(id)} role="alert" className="t-foot text-red">
          {error}
        </p>
      ) : null}
    </div>
  );
}
