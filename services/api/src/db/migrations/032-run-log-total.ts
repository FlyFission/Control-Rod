// A run's stored log is a trimmed array, so a line has no stable position once the oldest lines go.
// log_total counts every line ever stored for the run (it only grows), so a live view can hold a
// cursor into the log and the event stream can send just the lines after it. Additive: existing
// runs start from the lines they hold now.
export const RUN_LOG_TOTAL_SQL = `
alter table runs add column if not exists log_total bigint not null default 0;
update runs set log_total = coalesce(cardinality(log), 0) where log_total = 0 and log is not null;
`;

/** Reverses 032 for the migration preservation tests. */
export const RUN_LOG_TOTAL_DOWN_SQL = `
alter table runs drop column if exists log_total;
delete from schema_migrations where version = '032-run-log-total';
`;
