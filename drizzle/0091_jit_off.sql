-- The app's role runs without JIT compilation. The app's queries are short lookups whose cost estimate can still
-- pass jit_above_cost (correlated subqueries multiply it), and compiling one took longer than running it: the
-- Home query went from 1.3s to 30ms with JIT off. Set on the role, like 0070, because Neon's pooler doesn't pass
-- session settings through.
DO $$
BEGIN
  EXECUTE format('ALTER ROLE %I IN DATABASE %I SET jit = off', current_user, current_database());
END $$;
