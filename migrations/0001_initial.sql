-- Veridex schema.
--
-- What arrived, what the rules engine concluded, and what people decided are stored separately,
-- and none of them is ever overwritten:
--
--   imports -> source_records -> normalized_records -> issues -> review_decisions
--                                       |
--                                     homes
--
-- audit_events is filled by triggers, so the application cannot forget to record a change.

-- One uploaded file, kept byte for byte. A bad import is rolled back by status, never deleted.
create table imports (
  id             uuid primary key default gen_random_uuid(),
  filename       text not null check (btrim(filename) <> ''),
  original_file  bytea not null,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  headers        jsonb not null check (jsonb_typeof(headers) = 'array'),
  row_count      integer not null check (row_count > 0),
  notices        jsonb not null default '[]' check (jsonb_typeof(notices) = 'array'),
  -- "In the future" depends on the day, so the date the rules used is part of the result.
  analyzed_on    date not null,
  imported_by    text not null check (btrim(imported_by) <> ''),
  imported_at    timestamptz not null default now(),
  status         text not null default 'active' check (status in ('active', 'rolled_back')),
  rolled_back_by text check (btrim(rolled_back_by) <> ''),
  rolled_back_at timestamptz,
  rollback_reason text,
  check ((status = 'rolled_back') = (rolled_back_by is not null and rolled_back_at is not null))
);
-- The same file cannot count twice, but it can be imported again after a rollback.
create unique index imports_one_active_copy on imports (content_sha256) where status = 'active';
create index imports_by_time on imports (imported_at desc);

-- Each row exactly as it arrived, including columns Veridex did not recognize.
create table source_records (
  id         bigint generated always as identity primary key,
  import_id  uuid not null references imports (id) on delete restrict,
  row_number integer not null check (row_number > 0),
  cells      jsonb not null check (jsonb_typeof(cells) = 'array'),
  unique (import_id, row_number)
);

-- One physical home, shared by records from any import. Never based on supplied IDs.
create table homes (
  id         uuid primary key default gen_random_uuid(),
  match_key  text not null unique check (btrim(match_key) <> ''),
  created_at timestamptz not null default now()
);

-- What the rules engine made of one source record. Null means no value could be vouched for.
create table normalized_records (
  id                    bigint generated always as identity primary key,
  source_record_id      bigint not null unique references source_records (id) on delete restrict,
  home_id               uuid references homes (id) on delete restrict,
  external_id           text,
  status                text not null check (status in ('clean', 'fixed', 'review', 'rejected')),
  is_exact_copy         boolean not null default false,
  address               text,
  city                  text,
  state                 text check (state ~ '^[A-Z]{2}$'),
  zip                   text check (zip ~ '^[0-9]{5}$'),
  property_type         text,
  beds                  numeric check (beds >= 0),
  baths                 numeric check (baths >= 0),
  sqft                  numeric check (sqft > 0),
  year_built            integer check (year_built between 1600 and 2200),
  lot_sqft              numeric check (lot_sqft >= 0),
  list_price            numeric check (list_price > 0),
  arv_estimate          numeric check (arv_estimate >= 0),
  repair_estimate       numeric check (repair_estimate >= 0),
  rent_estimate_monthly numeric check (rent_estimate_monthly >= 0),
  days_listed           numeric check (days_listed >= 0),
  listing_status        text,
  source                text,
  listed_date           date
);
create index normalized_records_by_home on normalized_records (home_id);
create index normalized_records_by_source on normalized_records (source);

-- Every problem found, and what the engine did about it.
create table issues (
  id                   bigint generated always as identity primary key,
  normalized_record_id bigint not null references normalized_records (id) on delete restrict,
  code                 text not null check (btrim(code) <> ''),
  outcome              text not null check (outcome in ('fixed', 'filled', 'review', 'rejected')),
  field                text not null,
  original_value       text not null,
  new_value            text,
  reason               text not null check (btrim(reason) <> '')
);
create index issues_by_record on issues (normalized_record_id);
create index issues_by_code on issues (code, outcome);

-- What a person decided. Changing one's mind adds a row; the latest one counts.
--   approve: accept the value given (null accepts that it is blank)
--   edit:    use a corrected value
--   reject:  do not use any value
--   reopen:  put it back in the queue
create table review_decisions (
  id         bigint generated always as identity primary key,
  issue_id   bigint not null references issues (id) on delete restrict,
  action     text not null check (action in ('approve', 'edit', 'reject', 'reopen')),
  value      text,
  note       text,
  decided_by text not null check (btrim(decided_by) <> ''),
  decided_at timestamptz not null default now(),
  check (action <> 'edit' or btrim(coalesce(value, '')) <> ''),
  check (action not in ('reject', 'reopen') or value is null)
);
create index review_decisions_by_issue on review_decisions (issue_id, id desc);

-- Who or what changed something, from what, to what, and why.
create table audit_events (
  id                   bigint generated always as identity primary key,
  occurred_at          timestamptz not null default now(),
  actor_type           text not null check (actor_type in ('person', 'system')),
  actor                text not null,
  action               text not null,
  import_id            uuid not null references imports (id) on delete restrict,
  normalized_record_id bigint references normalized_records (id) on delete restrict,
  issue_id             bigint references issues (id) on delete restrict,
  review_decision_id   bigint references review_decisions (id) on delete restrict,
  field                text,
  old_value            text,
  new_value            text,
  reason               text
);
create index audit_events_by_record on audit_events (normalized_record_id, id);
create index audit_events_by_import on audit_events (import_id, id);

-- ---------------------------------------------------------------------------
-- Protection: history can be added to, not rewritten.

create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'restrict_violation';
end $$;

create trigger source_records_append_only before update or delete on source_records
  for each row execute function refuse_change();
create trigger issues_append_only before update or delete on issues
  for each row execute function refuse_change();
create trigger review_decisions_append_only before update or delete on review_decisions
  for each row execute function refuse_change();
create trigger audit_events_append_only before update or delete on audit_events
  for each row execute function refuse_change();
create trigger imports_no_delete before delete on imports
  for each row execute function refuse_change();
create trigger normalized_records_no_delete before delete on normalized_records
  for each row execute function refuse_change();

create trigger imports_no_truncate before truncate on imports execute function refuse_change();
create trigger source_records_no_truncate before truncate on source_records execute function refuse_change();
create trigger normalized_records_no_truncate before truncate on normalized_records execute function refuse_change();
create trigger issues_no_truncate before truncate on issues execute function refuse_change();
create trigger review_decisions_no_truncate before truncate on review_decisions execute function refuse_change();
create trigger audit_events_no_truncate before truncate on audit_events execute function refuse_change();

-- An import can change in one way only: from active to rolled back.
create function guard_import_update() returns trigger language plpgsql as $$
begin
  if old.status <> 'active' or new.status <> 'rolled_back'
     or (to_jsonb(new) - array['status', 'rolled_back_by', 'rolled_back_at', 'rollback_reason'])
        is distinct from
        (to_jsonb(old) - array['status', 'rolled_back_by', 'rolled_back_at', 'rollback_reason']) then
    raise exception 'an import can only be changed by rolling it back once'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger imports_guard_update before update on imports
  for each row execute function guard_import_update();

-- A record can be moved to another home (a person confirms a duplicate). Its values never change.
create function guard_normalized_update() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - 'home_id') is distinct from (to_jsonb(old) - 'home_id') then
    raise exception 'normalized values cannot be edited; record a review decision instead'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger normalized_records_guard_update before update on normalized_records
  for each row execute function guard_normalized_update();

create function guard_decision() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from issues i
    join normalized_records n on n.id = i.normalized_record_id
    join source_records s on s.id = n.source_record_id
    join imports m on m.id = s.import_id
    where i.id = new.issue_id and m.status = 'active'
  ) then
    raise exception 'this issue belongs to an import that is missing or rolled back'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger review_decisions_guard before insert on review_decisions
  for each row execute function guard_decision();

-- ---------------------------------------------------------------------------
-- Audit history, written by the database itself.

create function audit_import() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into audit_events (actor_type, actor, action, import_id, new_value)
    values ('person', new.imported_by, 'import.created', new.id, new.filename);
  else
    insert into audit_events (actor_type, actor, action, import_id, old_value, new_value, reason)
    values ('person', new.rolled_back_by, 'import.rolled_back', new.id, old.status, new.status, new.rollback_reason);
  end if;
  return null;
end $$;
create trigger imports_audit after insert or update on imports
  for each row execute function audit_import();

create function audit_issue() returns trigger language plpgsql as $$
begin
  insert into audit_events
    (actor_type, actor, action, import_id, normalized_record_id, issue_id, field, old_value, new_value, reason)
  select 'system', 'rules engine',
         case new.outcome when 'fixed' then 'value.fixed' when 'filled' then 'value.filled'
                          when 'rejected' then 'record.rejected' else 'value.flagged' end,
         s.import_id, new.normalized_record_id, new.id, new.field, new.original_value, new.new_value, new.reason
  from normalized_records n join source_records s on s.id = n.source_record_id
  where n.id = new.normalized_record_id;
  return null;
end $$;
create trigger issues_audit after insert on issues
  for each row execute function audit_issue();

create function audit_decision() returns trigger language plpgsql as $$
begin
  insert into audit_events
    (actor_type, actor, action, import_id, normalized_record_id, issue_id, review_decision_id,
     field, old_value, new_value, reason)
  select 'person', new.decided_by, 'review.' || new.action, s.import_id, n.id, i.id, new.id, i.field,
         case when previous.id is null then coalesce(i.new_value, i.original_value) else previous.value end,
         new.value, new.note
  from issues i
  join normalized_records n on n.id = i.normalized_record_id
  join source_records s on s.id = n.source_record_id
  left join lateral (
    select d.id, d.value from review_decisions d
    where d.issue_id = i.id and d.id < new.id order by d.id desc limit 1
  ) previous on true
  where i.id = new.issue_id;
  return null;
end $$;
create trigger review_decisions_audit after insert on review_decisions
  for each row execute function audit_decision();

create function audit_home_move() returns trigger language plpgsql as $$
begin
  -- The person is read from the transaction setting "veridex.actor", set by the application.
  insert into audit_events
    (actor_type, actor, action, import_id, normalized_record_id, field, old_value, new_value)
  select case when coalesce(current_setting('veridex.actor', true), '') = '' then 'system' else 'person' end,
         coalesce(nullif(current_setting('veridex.actor', true), ''), 'unknown'),
         'record.moved', s.import_id, new.id, 'home', old.home_id::text, new.home_id::text
  from source_records s where s.id = new.source_record_id;
  return null;
end $$;
create trigger normalized_records_audit_move after update of home_id on normalized_records
  for each row when (old.home_id is distinct from new.home_id) execute function audit_home_move();

-- ---------------------------------------------------------------------------
-- What still needs a person, worked out from the decisions so it cannot fall out of step.

create view review_queue as
select i.id as issue_id, i.code, i.field, i.original_value, i.reason,
       n.id as normalized_record_id, n.home_id, n.address, n.city, n.state, n.source,
       s.import_id, s.row_number
from issues i
join normalized_records n on n.id = i.normalized_record_id
join source_records s on s.id = n.source_record_id
join imports m on m.id = s.import_id and m.status = 'active'
left join lateral (
  select d.action from review_decisions d where d.issue_id = i.id order by d.id desc limit 1
) latest on true
where i.outcome = 'review' and coalesce(latest.action, 'reopen') = 'reopen';
