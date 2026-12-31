// Leave finished runs in place. On the first append the writer moves an old log into
// chunks and keeps just the optional trim notice in runs.log.
export const RUN_LOG_CHUNKS_SQL = `
alter table runs add column log_state jsonb;
create table run_log_chunks (
  run_id text not null references runs(id) on delete cascade,
  first_line bigint not null,
  lines text[] not null,
  line_count int generated always as (cardinality(lines)) stored,
  bytes bigint not null check (bytes >= 0),
  primary key (run_id, first_line),
  check (cardinality(lines) > 0)
);
create view run_log_snapshots with (security_invoker = true) as
  select r.id, r.body, r.log || array(
    select unnest(ordered.lines) from (
      select lines from run_log_chunks where run_id = r.id order by first_line
    ) ordered
  ) as log from runs r;
`;

// Only for the migration round-trip tests. Restore the complete visible log first.
export const RUN_LOG_CHUNKS_DOWN_SQL = `
update runs r set log = s.log from run_log_snapshots s where r.id = s.id and r.log_state is not null;
drop view run_log_snapshots;
drop table run_log_chunks;
alter table runs drop column log_state;
delete from schema_migrations where version = '035-run-log-chunks';
`;
