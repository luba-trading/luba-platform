-- =====================================================================
-- Luba Commodity Trading Platform — 0004 KYC
-- Investor identity verification (proposal Module 1):
--   * private storage buckets for KYC documents and bank deposit proofs
--   * KYC submissions (snapshot of the details the investor declared)
--   * KYC documents (files in storage, linked to a submission)
--   * submit_kyc (investor) and review_kyc (platform admin)
--
-- Flow: investor uploads files to kyc-documents/<their uid>/..., then
-- calls submit_kyc with their details and the file paths. Profile goes
-- to 'pending'. An admin approves or rejects. A rejected investor can
-- submit again; each attempt is a new submission row, so the history of
-- what was declared and decided is never lost.
--
-- ASSUMPTIONS (pending client confirmation):
--  * Investors must be 18 or older.
--  * Either a NIN (Ugandan national) or a passport number is required,
--    with the matching document (ID front, or passport bio page).
--  * A NIN or passport number can be approved on one account only.
--  * Corporate submissions need organisation details and a certificate
--    of incorporation; approving one grants the corporate_investor role.
--  * NIRA verification is done by the admin outside the system; the
--    admin records the NIRA verification ID when approving.
--  * Email/SMS notification of the decision is sent by a later
--    notifications service, not here.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Storage buckets (private). Files are evidence: no updates or
--    deletes from clients, so the app must upload with unique names
--    and never use upsert.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('kyc-documents', 'kyc-documents', false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('deposit-proofs', 'deposit-proofs', false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Each user uploads only into a folder named with their own uid.
create policy luba_private_docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id in ('kyc-documents', 'deposit-proofs')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Owners read their own files; admins and auditors read all.
create policy luba_private_docs_select on storage.objects for select to authenticated
  using (
    bucket_id in ('kyc-documents', 'deposit-proofs')
    and ((storage.foldername(name))[1] = auth.uid()::text or public.can_read_all())
  );

-- No update or delete policies: uploaded evidence is immutable.

-- ---------------------------------------------------------------------
-- 2. Types
-- ---------------------------------------------------------------------
create type public.kyc_applicant_type as enum ('individual', 'corporate');

create type public.kyc_submission_status as enum ('pending', 'approved', 'rejected');

create type public.kyc_document_type as enum (
  'national_id_front', 'national_id_back', 'passport_bio_page', 'selfie',
  'proof_of_address', 'certificate_of_incorporation', 'other'
);

-- ---------------------------------------------------------------------
-- 3. Submissions
-- ---------------------------------------------------------------------
create table public.kyc_submissions (
  id                        uuid primary key default gen_random_uuid(),
  investor_id               uuid not null references public.profiles (id) on delete restrict,
  applicant_type            public.kyc_applicant_type not null default 'individual',

  -- declared personal details (snapshot at submission time)
  full_legal_name           text not null check (length(trim(full_legal_name)) >= 3),
  date_of_birth             date not null,
  nin                       text check (nin ~ '^[A-Z0-9]{14}$'),
  national_id_card_number   text,
  passport_number           text check (passport_number ~ '^[A-Z0-9]{6,12}$'),
  phone                     text,
  email                     text,
  physical_address          text not null check (length(trim(physical_address)) >= 5),
  next_of_kin_name          text not null check (length(trim(next_of_kin_name)) >= 3),
  next_of_kin_phone         text not null check (next_of_kin_phone ~ '^\+?[0-9]{9,15}$'),

  -- corporate investors only
  organisation_name                 text,
  organisation_registration_number  text,
  organisation_tin                  text,

  -- review
  status                    public.kyc_submission_status not null default 'pending',
  nira_verification_id      text,
  reviewed_by               uuid references public.profiles (id),
  reviewed_at               timestamptz,
  review_note               text,
  created_at                timestamptz not null default now(),

  constraint has_identity_number check (nin is not null or passport_number is not null),
  constraint corporate_has_org check (
    applicant_type = 'individual' or (
      coalesce(trim(organisation_name), '') <> ''
      and coalesce(trim(organisation_registration_number), '') <> ''
    )
  ),
  constraint reviewed_consistent check (
    (status = 'pending') = (reviewed_at is null and reviewed_by is null)
  ),
  constraint rejection_has_reason check (
    status <> 'rejected' or coalesce(trim(review_note), '') <> ''
  )
);

create index kyc_submissions_investor_idx on public.kyc_submissions (investor_id, created_at desc);
create index kyc_submissions_pending_idx on public.kyc_submissions (created_at) where status = 'pending';

-- one open submission per investor
create unique index kyc_submissions_one_pending_uq
  on public.kyc_submissions (investor_id) where status = 'pending';

-- an identity number can be approved on one account only
create unique index kyc_submissions_nin_approved_uq
  on public.kyc_submissions (nin) where status = 'approved' and nin is not null;
create unique index kyc_submissions_passport_approved_uq
  on public.kyc_submissions (passport_number) where status = 'approved' and passport_number is not null;

-- Declared details never change after submission. The only allowed
-- update is the single review step: pending -> approved/rejected.
create or replace function public.kyc_submission_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  _review_cols text[] := array['status', 'nira_verification_id', 'reviewed_by', 'reviewed_at', 'review_note'];
begin
  if old.status <> 'pending' then
    raise exception 'KYC submission % has already been decided', old.id
      using errcode = 'insufficient_privilege';
  end if;
  if (to_jsonb(new) - _review_cols) is distinct from (to_jsonb(old) - _review_cols) then
    raise exception 'Declared KYC details cannot be changed; submit again instead'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger kyc_submissions_guard before update on public.kyc_submissions
  for each row execute function public.kyc_submission_guard();
create trigger kyc_submissions_no_delete before delete on public.kyc_submissions
  for each row execute function public.forbid_mutation();
create trigger kyc_submissions_no_truncate before truncate on public.kyc_submissions
  for each statement execute function public.forbid_mutation();
create trigger audit_kyc_submissions after insert or update on public.kyc_submissions
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 4. Documents (append-only)
-- ---------------------------------------------------------------------
create table public.kyc_documents (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null references public.kyc_submissions (id) on delete restrict,
  investor_id    uuid not null references public.profiles (id) on delete restrict,
  document_type  public.kyc_document_type not null,
  storage_path   text not null,       -- object name inside the kyc-documents bucket
  created_at     timestamptz not null default now(),
  unique (submission_id, storage_path)
);

create index kyc_documents_submission_idx on public.kyc_documents (submission_id);

create trigger kyc_documents_no_update_delete before update or delete on public.kyc_documents
  for each row execute function public.forbid_mutation();
create trigger kyc_documents_no_truncate before truncate on public.kyc_documents
  for each statement execute function public.forbid_mutation();
create trigger audit_kyc_documents after insert on public.kyc_documents
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 5. Profile KYC status can only change through submit_kyc/review_kyc.
--    Closes the gap where profiles_admin_update would let an admin set
--    'approved' directly with no submission or review record.
-- ---------------------------------------------------------------------
create or replace function public.profiles_kyc_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kyc_status is distinct from old.kyc_status
     and coalesce(current_setting('luba.kyc_write', true), '') <> 'on' then
    raise exception 'KYC status changes only through the KYC review process'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger profiles_kyc_status_guard before update on public.profiles
  for each row execute function public.profiles_kyc_status_guard();

-- ---------------------------------------------------------------------
-- 6. Row Level Security
-- ---------------------------------------------------------------------
alter table public.kyc_submissions enable row level security;
alter table public.kyc_documents   enable row level security;

create policy kyc_submissions_select on public.kyc_submissions for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
create policy kyc_documents_select on public.kyc_documents for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.kyc_submissions, public.kyc_documents
  from anon, authenticated;
revoke all on public.kyc_submissions, public.kyc_documents from anon;

-- ---------------------------------------------------------------------
-- 7. submit_kyc (investor)
--    _documents: [{"type": "national_id_front", "path": "<uid>/<file>"}, ...]
--    Every path must already be uploaded to kyc-documents by this user.
-- ---------------------------------------------------------------------
create or replace function public.submit_kyc(
  _full_legal_name          text,
  _date_of_birth            date,
  _physical_address         text,
  _next_of_kin_name         text,
  _next_of_kin_phone        text,
  _documents                jsonb,
  _nin                      text default null,
  _national_id_card_number  text default null,
  _passport_number          text default null,
  _applicant_type           public.kyc_applicant_type default 'individual',
  _organisation_name                 text default null,
  _organisation_registration_number  text default null,
  _organisation_tin                  text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid      uuid := auth.uid();
  _profile  public.profiles;
  _nin_n    text := nullif(upper(regexp_replace(coalesce(_nin, ''), '\s', '', 'g')), '');
  _pass_n   text := nullif(upper(regexp_replace(coalesce(_passport_number, ''), '\s', '', 'g')), '');
  _kin_ph   text := regexp_replace(coalesce(_next_of_kin_phone, ''), '[\s-]', '', 'g');
  _doc      jsonb;
  _type     public.kyc_document_type;
  _path     text;
  _types    public.kyc_document_type[] := '{}';
  _paths    text[] := '{}';
  _id       uuid;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_roles where user_id = _uid
                 and role in ('investor', 'corporate_investor')) then
    raise exception 'Only investors submit KYC' using errcode = 'insufficient_privilege';
  end if;

  select * into _profile from public.profiles where id = _uid for update;
  if not found or not _profile.is_active then
    raise exception 'Account not found or inactive';
  end if;
  if _profile.kyc_status = 'pending' then
    raise exception 'Your documents are already under review';
  end if;
  if _profile.kyc_status = 'approved' then
    raise exception 'Your account is already verified';
  end if;

  if _date_of_birth is null or _date_of_birth > (current_date - interval '18 years')::date then
    raise exception 'You must be 18 or older to invest';
  end if;
  if _nin_n is null and _pass_n is null then
    raise exception 'Enter your NIN or your passport number';
  end if;
  if _nin_n is not null and _nin_n !~ '^[A-Z0-9]{14}$' then
    raise exception 'NIN must be 14 letters and numbers';
  end if;
  if _kin_ph !~ '^\+?[0-9]{9,15}$' then
    raise exception 'Next of kin phone number is not valid';
  end if;
  if _applicant_type = 'corporate' and (
       coalesce(trim(_organisation_name), '') = ''
       or coalesce(trim(_organisation_registration_number), '') = '') then
    raise exception 'Enter the organisation name and registration number';
  end if;

  -- the same identity cannot be verified on two accounts
  if exists (select 1 from public.kyc_submissions
             where status = 'approved' and investor_id <> _uid
               and ((_nin_n is not null and nin = _nin_n)
                 or (_pass_n is not null and passport_number = _pass_n))) then
    raise exception 'This ID is already verified on another account. Contact support.';
  end if;

  -- documents
  if _documents is null or jsonb_typeof(_documents) <> 'array' or jsonb_array_length(_documents) = 0 then
    raise exception 'Upload at least one identity document';
  end if;
  if jsonb_array_length(_documents) > 10 then
    raise exception 'Too many documents (maximum 10)';
  end if;

  for _doc in select * from jsonb_array_elements(_documents) loop
    begin
      _type := (_doc ->> 'type')::public.kyc_document_type;
    exception when invalid_text_representation then
      raise exception 'Unknown document type: %', _doc ->> 'type';
    end;
    _path := _doc ->> 'path';
    if _type is null or coalesce(_path, '') = '' then
      raise exception 'Each document needs a type and a path';
    end if;
    if split_part(_path, '/', 1) <> _uid::text then
      raise exception 'Invalid document path';
    end if;
    if _path = any (_paths) then
      raise exception 'The same file was attached twice';
    end if;
    if not exists (select 1 from storage.objects o
                   where o.bucket_id = 'kyc-documents' and o.name = _path) then
      raise exception 'Document not found in storage: %', _path;
    end if;
    _types := _types || _type;
    _paths := _paths || _path;
  end loop;

  if _nin_n is not null and _pass_n is null and not ('national_id_front' = any (_types)) then
    raise exception 'Upload the front of your national ID';
  end if;
  if _pass_n is not null and _nin_n is null and not ('passport_bio_page' = any (_types)) then
    raise exception 'Upload the photo page of your passport';
  end if;
  if _nin_n is not null and _pass_n is not null
     and not ('national_id_front' = any (_types) or 'passport_bio_page' = any (_types)) then
    raise exception 'Upload your national ID or passport';
  end if;
  if _applicant_type = 'corporate' and not ('certificate_of_incorporation' = any (_types)) then
    raise exception 'Upload the certificate of incorporation';
  end if;

  insert into public.kyc_submissions (
    investor_id, applicant_type, full_legal_name, date_of_birth, nin,
    national_id_card_number, passport_number, phone, email, physical_address,
    next_of_kin_name, next_of_kin_phone,
    organisation_name, organisation_registration_number, organisation_tin)
  values (
    _uid, _applicant_type, trim(_full_legal_name), _date_of_birth, _nin_n,
    nullif(upper(trim(_national_id_card_number)), ''), _pass_n,
    _profile.phone, _profile.email, trim(_physical_address),
    trim(_next_of_kin_name), _kin_ph,
    nullif(trim(_organisation_name), ''), nullif(trim(_organisation_registration_number), ''),
    nullif(trim(_organisation_tin), ''))
  returning id into _id;

  insert into public.kyc_documents (submission_id, investor_id, document_type, storage_path)
  select _id, _uid, t, p from unnest(_types, _paths) as d(t, p);

  perform set_config('luba.kyc_write', 'on', true);
  update public.profiles set kyc_status = 'pending' where id = _uid;
  perform set_config('luba.kyc_write', '', true);

  return _id;
exception
  when unique_violation then
    raise exception 'Your documents are already under review';
end;
$$;

-- ---------------------------------------------------------------------
-- 8. review_kyc (platform admin)
-- ---------------------------------------------------------------------
create or replace function public.review_kyc(
  _submission_id         uuid,
  _approve               boolean,
  _note                  text default null,
  _nira_verification_id  text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _s public.kyc_submissions;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review KYC' using errcode = 'insufficient_privilege';
  end if;

  select * into _s from public.kyc_submissions where id = _submission_id for update;
  if not found then
    raise exception 'KYC submission not found';
  end if;
  if _s.investor_id = auth.uid() then
    raise exception 'You cannot review your own KYC submission' using errcode = 'insufficient_privilege';
  end if;
  if _s.status <> 'pending' then
    raise exception 'This submission was already %', _s.status;
  end if;
  if _approve is null then
    raise exception 'Choose approve or reject';
  end if;
  if not _approve and coalesce(trim(_note), '') = '' then
    raise exception 'Give a reason for rejecting, so the investor knows what to fix';
  end if;

  perform 1 from public.profiles where id = _s.investor_id for update;

  update public.kyc_submissions
     set status = case when _approve then 'approved' else 'rejected' end::public.kyc_submission_status,
         nira_verification_id = nullif(trim(_nira_verification_id), ''),
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         review_note = nullif(trim(_note), '')
   where id = _s.id;

  perform set_config('luba.kyc_write', 'on', true);
  if _approve then
    update public.profiles
       set kyc_status = 'approved', full_name = _s.full_legal_name
     where id = _s.investor_id;

    if _s.applicant_type = 'corporate' then
      insert into public.user_roles (user_id, role, granted_by)
      values (_s.investor_id, 'corporate_investor', auth.uid())
      on conflict (user_id, role) do nothing;
    end if;
  else
    update public.profiles set kyc_status = 'rejected' where id = _s.investor_id;
  end if;
  perform set_config('luba.kyc_write', '', true);
exception
  when unique_violation then
    raise exception 'This ID is already verified on another account';
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Bank deposits: the proof file must now actually exist in the
--    deposit-proofs bucket (the bucket did not exist before this
--    migration). Same signature, so existing grants are kept.
-- ---------------------------------------------------------------------
create or replace function public.submit_bank_deposit(
  _amount_ugx bigint, _bank_reference text, _proof_path text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare _id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if public._wallet_account(auth.uid()) is null then
    raise exception 'No wallet on this account';
  end if;
  if coalesce(trim(_bank_reference), '') = '' or coalesce(trim(_proof_path), '') = '' then
    raise exception 'Bank reference and proof of payment are required';
  end if;
  -- proof must live in the investor's own folder and be uploaded
  if split_part(_proof_path, '/', 1) <> auth.uid()::text then
    raise exception 'Invalid proof file path';
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'deposit-proofs' and o.name = _proof_path) then
    raise exception 'Proof of payment file not found. Upload it again.';
  end if;

  insert into public.bank_deposit_requests (investor_id, amount_ugx, bank_reference, proof_path)
  values (auth.uid(), _amount_ugx, trim(_bank_reference), _proof_path)
  returning id into _id;
  return _id;
exception
  when unique_violation then
    raise exception 'This bank reference has already been submitted';
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.kyc_submission_guard(), public.profiles_kyc_status_guard()
from public, anon, authenticated;

revoke execute on function
  public.submit_kyc(text, date, text, text, text, jsonb, text, text, text,
                    public.kyc_applicant_type, text, text, text),
  public.review_kyc(uuid, boolean, text, text)
from public, anon;

grant execute on function
  public.submit_kyc(text, date, text, text, text, jsonb, text, text, text,
                    public.kyc_applicant_type, text, text, text),
  public.review_kyc(uuid, boolean, text, text)
to authenticated;
