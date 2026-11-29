// Control Room v2: historical usage limit snapshots for burndown projections (30-day retention)
// and operator provider pause controls with optional auto-resume at limit reset.
export const CONTROL_ROOM_V2_SQL = `
create table usage_limit_snapshots (
  id bigserial primary key,
  provider_id text not null,
  window_id text not null,
  used_percent double precision not null,
  window_minutes integer,
  resets_at timestamptz,
  observed_at timestamptz,
  recorded_at timestamptz not null default now()
);

create index usage_limit_snapshots_lookup
  on usage_limit_snapshots (provider_id, window_id, recorded_at desc);

create table provider_pauses (
  provider_id text primary key,
  paused_at timestamptz not null default now(),
  auto_resume_at_reset boolean not null default true,
  resets_at timestamptz
);
`;

/** Reverses 029 for migration preservation tests. */
export const CONTROL_ROOM_V2_DOWN_SQL = `
drop table if exists provider_pauses;
drop table if exists usage_limit_snapshots;
delete from schema_migrations where version = '029-control-room-v2';
`;
