/**
 * `npm run db:seed-local-accounts` — a few demo accounts in each state the admin console's People tab shows:
 * banned by an admin (`disabled_at`), paused by the person (`deactivated_at`) and gone quiet for over 30 days.
 * Safe to run again: it finds or creates each account and sets its state. LOCAL databases only.
 */
import process from "node:process";

import { registerAccount } from "../../lib/auth";
import { getPool, oneOrNull, withClient } from "../../lib/db";

import { fail, isSeedError, looksRemote } from "../seed-reading/helpers";
import { DEMO_PASSWORD } from "./data";

const ACCOUNTS = [
  { username: "demo_bia", name: "Bia Duarte", state: "disabled", daysAgo: 12 },
  { username: "demo_caio", name: "Caio Mendes", state: "disabled", daysAgo: 40 },
  { username: "demo_nina", name: "Nina Prado", state: "deactivated", daysAgo: 5 },
  { username: "demo_ze", name: "Zé Ramos", state: "idle", daysAgo: 45 },
] as const;

async function main(): Promise<void> {
  if (looksRemote()) fail("db:seed-local-accounts só roda num banco local (DATABASE_URL em localhost). Nada foi feito.");
  console.log("\n\x1b[1mdb:seed-local-accounts\x1b[0m");
  for (const spec of ACCOUNTS) {
    const existing = await withClient((client) => oneOrNull<{ id: string }>(
      client, "SELECT id FROM users WHERE username_normalized = $1 AND deleted_at IS NULL", [spec.username],
    ));
    const id = existing?.id ?? (await registerAccount({ name: spec.name, username: spec.username, password: DEMO_PASSWORD })).user.id;
    const at = `now() - make_interval(days => ${spec.daysAgo})`;
    await withClient(async (client) => {
      // Joined a while before the state began, last seen when it began.
      await client.query(`UPDATE users SET created_at = ${at} - interval '30 days', disabled_at = NULL, deactivated_at = NULL WHERE id = $1`, [id]);
      await client.query(`UPDATE sessions SET created_at = ${at} - interval '1 day', last_seen_at = ${at} WHERE user_id = $1`, [id]);
      if (spec.state === "disabled") {
        await client.query(`UPDATE users SET disabled_at = ${at} WHERE id = $1`, [id]);
        await client.query("UPDATE sessions SET revoked_at = now(), revoke_reason = 'admin_disable' WHERE user_id = $1 AND revoked_at IS NULL", [id]);
      } else if (spec.state === "deactivated") {
        await client.query(`UPDATE users SET deactivated_at = ${at} WHERE id = $1`, [id]);
        await client.query("UPDATE sessions SET revoked_at = now(), revoke_reason = 'account_deactivated' WHERE user_id = $1 AND revoked_at IS NULL", [id]);
      }
    });
    console.log(`  · @${spec.username}: ${spec.state === "disabled" ? "desativada pelo admin" : spec.state === "deactivated" ? "pausada pela pessoa" : `sem entrar há ${spec.daysAgo} dias`}`);
  }
  console.log(`\nSenha "${DEMO_PASSWORD}". Todos os dados são inventados.`);
  await getPool().end();
}

main().catch(async (error: unknown) => {
  console.error(`\n\x1b[31m${isSeedError(error) ? error.message : error instanceof Error ? error.stack : String(error)}\x1b[0m`);
  await getPool().end().catch(() => undefined);
  process.exitCode = 1;
});
