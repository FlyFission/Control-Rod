// Leave finished runs in place. On the first append the writer moves an old log into
// chunks and leaves a version warning and any trim notice in runs.log.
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
-- An old process can survive the startup version check. Refuse its array
-- updates even before conversion. A new append has already stored its tail.
create function check_run_log_append() returns trigger language plpgsql as $$
begin
  if new.log_state is null or new.log_total <= old.log_total or
     new.log_total is distinct from (
       select first_line + line_count from run_log_chunks
       where run_id = new.id order by first_line desc limit 1
     ) then
    raise exception 'Run log append refused after migration 035. Stop old API processes and upgrade all writers.';
  end if;
  return new;
end;
$$;
create trigger check_run_log_append before update of log, log_total, log_state on runs
  for each row
  execute function check_run_log_append();

create view run_log_snapshots with (security_invoker = true) as
  select r.id, r.body, (case when r.log_state is null then r.log else r.log[2:] end) || array(
    select l.line from (
      select first_line, lines from run_log_chunks where run_id = r.id order by first_line
    ) c
    cross join lateral unnest(c.lines) with ordinality as l(line, ord)
    order by c.first_line, l.ord
  ) as log from runs r;
`;

// Disposable round-trip tests only. A legacy array cannot represent an open mask
// after trimming its opener. Refuse every open mask before changing the schema.
// Never reverse a live database. Fix forward or restore a tested pre-upgrade
// checkpoint after reconciling all later writes and external deliveries.
export const RUN_LOG_CHUNKS_DOWN_SQL = `
lock table runs in access exclusive mode;
do $$
begin
  if exists (select from runs where (log_state->>'open')::boolean) then
    raise exception 'Cannot reverse 035 with open masking state. Keep the upgraded database.';
  end if;
end;
$$;
drop trigger check_run_log_append on runs;
drop function check_run_log_append();
update runs r set log = s.log from run_log_snapshots s where r.id = s.id and r.log_state is not null;
drop view run_log_snapshots;
drop table run_log_chunks;
alter table runs drop column log_state;
delete from schema_migrations where version = '035-run-log-chunks';
`;
