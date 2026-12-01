-- Hurdle worker schema. Idempotent: applied at every boot. Web reads these tables; never rename columns.

CREATE TABLE IF NOT EXISTS vaults (
  address        text PRIMARY KEY,
  curator        text NOT NULL,
  pool_id        text NOT NULL,
  created_block  bigint NOT NULL,
  created_tx     text NOT NULL,
  carry_bps      integer,
  min_bond_bps   integer,
  max_tick_dev   integer,
  epoch_seconds  bigint,
  label          text
);

CREATE TABLE IF NOT EXISTS events (
  id         bigserial PRIMARY KEY,
  vault      text NOT NULL,
  block      bigint NOT NULL,
  tx         text NOT NULL,
  log_index  integer NOT NULL,
  ts         timestamptz NOT NULL,
  name       text NOT NULL,
  args       jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tx, log_index)
);
CREATE INDEX IF NOT EXISTS events_vault_block_idx ON events (vault, block DESC, log_index DESC);
CREATE INDEX IF NOT EXISTS events_name_idx ON events (name);

CREATE TABLE IF NOT EXISTS snapshots (
  vault        text NOT NULL,
  block        bigint NOT NULL,
  ts           timestamptz NOT NULL,
  nav          numeric,
  bond         numeric,
  bond_value   numeric,
  deficit      numeric,
  fired        boolean,
  total_supply numeric,
  lo           integer,
  hi           integer,
  tick         integer,
  PRIMARY KEY (vault, block)
);
CREATE INDEX IF NOT EXISTS snapshots_vault_ts_idx ON snapshots (vault, ts DESC);

-- pool_ticks is keyed by pool id (a redeploy changes the pool; mixing pools made the price chart garbage).
-- Idempotent migration of the old single-pool shape (PRIMARY KEY (block), no pool_id): add the column, drop
-- the old primary key and the unattributable legacy rows (a few days of chart history, rebuilt by the indexer).
CREATE TABLE IF NOT EXISTS pool_ticks (
  pool_id     text,
  block       bigint NOT NULL,
  ts          timestamptz NOT NULL,
  tick        integer NOT NULL,
  sqrt_price  numeric NOT NULL
);
ALTER TABLE pool_ticks ADD COLUMN IF NOT EXISTS pool_id text;
ALTER TABLE pool_ticks DROP CONSTRAINT IF EXISTS pool_ticks_pkey;
DELETE FROM pool_ticks WHERE pool_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pool_ticks_pool_block_idx ON pool_ticks (pool_id, block);
CREATE INDEX IF NOT EXISTS pool_ticks_ts_idx ON pool_ticks (pool_id, ts DESC);

CREATE TABLE IF NOT EXISTS keeper_runs (
  id      bigserial PRIMARY KEY,
  ts      timestamptz NOT NULL DEFAULT now(),
  action  text NOT NULL,
  vault   text,
  tx      text,
  ok      boolean NOT NULL,
  note    text
);
-- skipped: the keeper simulated the call, it would revert for an expected reason (note = decoded error name); not a failure.
ALTER TABLE keeper_runs ADD COLUMN IF NOT EXISTS skipped boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS keeper_runs_ts_idx ON keeper_runs (ts DESC);

CREATE TABLE IF NOT EXISTS cursor (
  name   text PRIMARY KEY,
  block  bigint NOT NULL
);

-- gas drip for the browser demo wallet (POST /drip): one row per sent drip, used for the per-address, per-IP and daily limits.
CREATE TABLE IF NOT EXISTS drips (
  id      bigserial PRIMARY KEY,
  ts      timestamptz NOT NULL DEFAULT now(),
  address text NOT NULL,
  ip      text NOT NULL,
  wei     numeric NOT NULL,
  tx      text
);
CREATE INDEX IF NOT EXISTS drips_address_ts_idx ON drips (address, ts DESC);
CREATE INDEX IF NOT EXISTS drips_ip_ts_idx ON drips (ip, ts DESC);

-- browser debug logs (POST /log, GET /logs): only written when a client opens the app with ?debug=1. Pruned after 3 days.
CREATE TABLE IF NOT EXISTS client_logs (
  id      bigserial PRIMARY KEY,
  ts      timestamptz NOT NULL,
  session text NOT NULL,
  kind    text NOT NULL,
  data    jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS client_logs_session_id_idx ON client_logs (session, id);
CREATE INDEX IF NOT EXISTS client_logs_ts_idx ON client_logs (ts);

-- curator-set display names (POST /name, signed by the vault's curator). The web shows name, else the built-in label, else the address.
CREATE TABLE IF NOT EXISTS vault_names (
  vault   text PRIMARY KEY,
  name    text NOT NULL,
  curator text NOT NULL,
  sig     text NOT NULL,
  ts      timestamptz NOT NULL DEFAULT now()
);
