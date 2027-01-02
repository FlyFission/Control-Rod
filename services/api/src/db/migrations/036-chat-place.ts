// Where a chat is filed: the project it belongs to and the request a side chat came from.
// Null until a person's own browser files it. Only IDs are kept.
export const CHAT_PLACE_SQL = `
alter table chat_threads add column place jsonb check (jsonb_typeof(place) = 'object');
`;
export const CHAT_PLACE_DOWN_SQL = `
alter table chat_threads drop column place;
delete from schema_migrations where version = '036-chat-place';
`;
