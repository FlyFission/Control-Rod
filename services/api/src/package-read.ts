import type { Db, Tx } from "./db/index.js";
import type { PackageRow } from "./work-types.js";

export async function currentPackage(q: Db | Tx, id: string, lock = false): Promise<PackageRow | null> {
  const r = await q.query<PackageRow>(
    `select * from packages where id = $1 order by revision desc limit 1${lock ? " for update" : ""}`,
    [id],
  );
  return r.rows[0] ?? null;
}
