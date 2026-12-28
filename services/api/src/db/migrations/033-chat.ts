// Private chat is deliberately absent from captures, daemon jobs and shared events.
export const CHAT_SQL = `
create table chat_threads (
  id text primary key, org text not null, member text not null,
  title text not null default 'New chat', touched timestamptz not null default now(),
  unique(id,org,member)
);
create index chat_recent on chat_threads(org,member,touched desc);
create table chat_turns (
  id text primary key, thread text not null, org text not null, member text not null,
  request_key text not null, fingerprint text not null, payload jsonb not null,
  created timestamptz not null default clock_timestamp(),
  foreign key(thread,org,member) references chat_threads(id,org,member) on delete cascade,
  unique(thread,request_key), unique(thread,id)
);
create table chat_holds (
  id text primary key, thread text not null, turn_id text not null, title text not null,
  body text not null, digest text not null, state text not null check(state in ('held','withdrawn')),
  foreign key(thread,turn_id) references chat_turns(thread,id) on delete cascade,
  unique(thread,digest)
);
`;
export const CHAT_DOWN_SQL = `
drop table if exists chat_holds,chat_turns,chat_threads;
delete from schema_migrations where version = '033-chat';
`;
