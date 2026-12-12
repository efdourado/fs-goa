/**
 * `npm run db:seed-local-system` — something to look at in the admin console's System tab: permanent deletions of
 * every kind for the bars, by the first platform admin. Safe to run again: it replaces its own rows (ids
 * `seed_sys_…`) and clears the admin actions older versions of it added. LOCAL databases only.
 */
import process from "node:process";

import { getPool, withClient } from "../../lib/db";

import { fail, isSeedError, looksRemote } from "../seed-reading/helpers";

/** How many of each kind to log as deleted for good (on top of whatever the database already holds). */
const DELETIONS: Record<string, number> = { entry: 41, challenge: 12, catalog_item: 9, group: 3, catalog_attribute_def: 5, account: 2 };

async function main(): Promise<void> {
  if (looksRemote()) fail("db:seed-local-system só roda num banco local (DATABASE_URL em localhost). Nada foi feito.");
  console.log("\n\x1b[1mdb:seed-local-system\x1b[0m");
  await withClient(async (client) => {
    const admin = (await client.query<{ id: string; username: string }>(
      "SELECT id, username FROM users WHERE platform_admin AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
    )).rows[0];
    if (!admin) fail("Nenhum admin da plataforma neste banco: marque uma conta com platform_admin antes.");


    await client.query("DELETE FROM admin_actions WHERE id LIKE 'seed\\_sys\\_%'");
    await client.query("DELETE FROM system_audit_events WHERE id LIKE 'seed\\_sys\\_%'");
    let deleted = 0;
    for (const [kind, count] of Object.entries(DELETIONS)) {
      for (let index = 0; index < count; index += 1) {
        await client.query(
          `INSERT INTO system_audit_events (id, actor_user_id, action, entity_kind, entity_id_hash, counts, created_at)
           VALUES ($1, $2, $3, $4, md5(random()::text), '{}', now() - make_interval(hours => $5))`,
          [`seed_sys_d_${kind}_${index}`, kind === "account" ? null : admin.id, `${kind}.${kind === "account" ? "deleted" : "purged"}`, kind, index * 7],
        );
        deleted += 1;
      }
    }
    console.log(`  · ${deleted} exclusões permanentes, por @${admin.username}. Tudo inventado.`);
  });
  await getPool().end();
}

main().catch(async (error: unknown) => {
  console.error(`\n\x1b[31m${isSeedError(error) ? error.message : error instanceof Error ? error.stack : String(error)}\x1b[0m`);
  await getPool().end().catch(() => undefined);
  process.exitCode = 1;
});
