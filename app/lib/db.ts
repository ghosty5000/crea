// Store code that writes more than one row sends every statement through batch, so the rows land
// together or not at all. D1 runs a batch as one SQL transaction and rolls the whole batch back when
// any statement fails. test/batch.test.ts proves that on D1 itself. Only app/lib/store.ts calls this: it is the one
// file that may run a query (the lint rule crea/db-only-in-store).
export function batch(db: D1Database, statements: [D1PreparedStatement, ...D1PreparedStatement[]]): Promise<D1Result[]> {
  return db.batch(statements);
}
