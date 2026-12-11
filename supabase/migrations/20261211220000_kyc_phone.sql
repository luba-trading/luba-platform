-- =====================================================================
-- Luba Commodity Trading Platform — Phone number at KYC
--
-- Investors sign in with email, so profiles.phone is empty for them and
-- admins had no number to reach an investor on. submit_kyc now takes the
-- phone number (required when the profile has none) and stores it on the
-- submission. It is copied onto the profile only when an admin approves
-- the submission, so an unverified number never lands on the profile.
--
-- A phone number already on another account is refused, as with NIN and
-- passport numbers. Numbers are stored as digits with the country code
-- and no '+' (256772123456), the format Supabase Auth and the farmers
-- table already use. Local Ugandan numbers (0772..., 772...) get 256.
--
-- submit_kyc gains a parameter, so the old version is dropped (an
-- overload would make named-argument calls from the app ambiguous).
-- =====================================================================

drop function public.submit_kyc(
  text, date, text, text, text, jsonb, text, text, text,
                    public.kyc_applicant_type, text, text, text
);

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
  _organisation_tin                  text default null,
  _phone                             text default null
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
  _phone_n  text;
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
  -- Phone: the profile's number when it has one (it came from sign-up),
  -- otherwise the number declared here, as digits with country code.
  _phone_n := coalesce(_profile.phone,
                       nullif(regexp_replace(coalesce(_phone, ''), '[^0-9]', '', 'g'), ''));
  if _phone_n is null then
    raise exception 'Enter your phone number';
  end if;
  if _profile.phone is null then
    if _phone_n ~ '^07[0-9]{8}$' then
      _phone_n := '256' || substr(_phone_n, 2);
    elsif _phone_n ~ '^7[0-9]{8}$' then
      _phone_n := '256' || _phone_n;
    end if;
    if _phone_n !~ '^[1-9][0-9]{8,14}$' or (_phone_n like '256%' and _phone_n !~ '^256[0-9]{9}$') then
      raise exception 'Enter your phone number with its country code, for example +256 772 123456';
    end if;
    if exists (select 1 from public.profiles
               where id <> _uid and phone is not null
                 and regexp_replace(phone, '\D', '', 'g') = regexp_replace(_phone_n, '\D', '', 'g')) then
      raise exception 'This phone number is already registered on another account. Contact support.';
    end if;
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
    _phone_n, _profile.email, trim(_physical_address),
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

    -- Give the profile the phone number declared at KYC if it has none,
    -- unless another account has taken that number since.
    update public.profiles p
       set phone = _s.phone
     where p.id = _s.investor_id and p.phone is null and _s.phone is not null
       and not exists (select 1 from public.profiles o
                       where o.id <> p.id and o.phone is not null
                         and regexp_replace(o.phone, '\D', '', 'g') = regexp_replace(_s.phone, '\D', '', 'g'));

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

revoke execute on function public.submit_kyc(
  text, date, text, text, text, jsonb, text, text, text,
                    public.kyc_applicant_type, text, text, text, text
) from public, anon;

grant execute on function public.submit_kyc(
  text, date, text, text, text, jsonb, text, text, text,
                    public.kyc_applicant_type, text, text, text, text
) to authenticated;
