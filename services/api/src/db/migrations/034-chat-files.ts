// What a person attached to a question. Kept beside the turn, which is rewritten as an answer grows.
export const CHAT_FILES_SQL = `
create table chat_files (
  id text primary key, thread text not null, turn_id text not null,
  position integer not null, kind text not null check(kind in ('text','image')),
  title text not null, type text not null, body bytea not null,
  foreign key(thread,turn_id) references chat_turns(thread,id) on delete cascade,
  unique(turn_id,position)
);
`;
export const CHAT_FILES_DOWN_SQL = `
drop table if exists chat_files;
delete from schema_migrations where version = '034-chat-files';
`;
