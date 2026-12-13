// A run's stored log is a trimmed array, so a line has no stable position once the oldest lines go.
// log_total counts every line ever stored for the run (it only grows), so a live view can hold a
// cursor into the log and the event stream can send just the lines after it. Additive and
// rewrites no row: existing runs count from zero, which is still a cursor (only its continuity is
// compared), and a finished run's log never grows again.
export const RUN_LOG_TOTAL_SQL = `
alter table runs add column if not exists log_total bigint not null default 0;
`;

/** Reverses 032 for the migration preservation tests. */
export const RUN_LOG_TOTAL_DOWN_SQL = `
alter table runs drop column if exists log_total;
delete from schema_migrations where version = '032-run-log-total';
`;
