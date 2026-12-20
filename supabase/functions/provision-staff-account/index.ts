// Provisions a staff account after a second-admin approval.
// Called by an admin from the browser. Uses the service role to create the auth
// user with a confirmed email and NO password. Nobody sets one for them: an admin who
// chose a staff member's password could sign in as that person, which defeats the point
// of a second admin approving the account. The staff member signs in with an emailed
// code and may then set a password of their own (Change password, or Forgot password).
//
// Flow:
//   1. Verify caller is an admin (JWT).
//   2. Mark invite approved (DB enforces maker-checker + expiry + no existing account).
//   3. Create auth user with staff_invite_id metadata; handle_new_user() trigger
//      applies the invited role/hub and activates the invite (no investor role/wallet).
//   4. On creation failure, mark invite failed.
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'Missing authorization' }, 401)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  // Identify caller.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  })
  const { data: userData, error: userError } = await userClient.auth.getUser()
  if (userError || !userData?.user) return json({ error: 'Not signed in' }, 401)
  const approverId = userData.user.id

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  })

  // Confirm caller is a platform admin.
  const { data: roleRow, error: roleError } = await admin
    .from('user_roles')
    .select('role')
    .eq('user_id', approverId)
    .eq('role', 'platform_admin')
    .maybeSingle()
  if (roleError) return json({ error: roleError.message }, 500)
  if (!roleRow) return json({ error: 'Only platform admins can approve staff invites' }, 403)

  let body: { invite_id?: string; password?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }

  const inviteId = String(body.invite_id ?? '').trim()
  if (!inviteId) return json({ error: 'invite_id is required' }, 400)
  // Refused, not ignored, so an old browser tab that still sends one is told why.
  if (body.password !== undefined) {
    return json({ error: 'An admin can no longer set a staff member\'s password. They sign in with an emailed code and set their own.' }, 400)
  }

  // Approve in DB (enforces maker-checker, expiry, existing-account check).
  const { data: invite, error: approveError } = await admin.rpc('_approve_staff_invite_for_provision', {
    _invite_id: inviteId,
    _approver_id: approverId,
  })
  if (approveError || !invite) {
    return json({ error: approveError?.message ?? 'Could not approve invite' }, 400)
  }

  // Create the auth user. The handle_new_user() trigger applies role/hub and
  // activates the invite (no investor role/wallet).
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: invite.email,
    email_confirm: true,
    user_metadata: {
      staff_invite_id: invite.id,
      full_name: invite.full_name ?? '',
    },
  })

  if (createError || !created?.user) {
    const message = createError?.message ?? 'Could not create auth user'
    await admin.rpc('_fail_staff_invite', { _invite_id: inviteId, _message: message })
    return json({ error: message }, 400)
  }

  // Defensive: ensure invite is activated (trigger should have done this).
  const { error: activateError } = await admin.rpc('_activate_staff_invite', {
    _invite_id: inviteId,
    _auth_user_id: created.user.id,
  })
  if (activateError) {
    return json({
      error: `The account was created, but the invite was not marked active: ${activateError.message}. Do not create it again.`,
    }, 500)
  }

  return json({
    ok: true,
    invite_id: inviteId,
    user_id: created.user.id,
    email: invite.email,
    role: invite.role,
  })
})
