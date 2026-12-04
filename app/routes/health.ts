declare const __CREA_RELEASE__: string;

export function loader() {
  return Response.json({ ok: true, release: __CREA_RELEASE__ });
}
