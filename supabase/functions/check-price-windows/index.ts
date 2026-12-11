// Alerts admins when a 09:00 or 21:00 price window has closed with an active commodity
// still unpriced. Call it every 5 minutes (service role only). It only queues
// notifications; `dispatch-notifications` sends them.
import { createClient } from 'npm:@supabase/supabase-js@2'

Deno.serve(async (req) => {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  if (req.headers.get('Authorization') !== `Bearer ${serviceKey}`) {
    return new Response('Forbidden', { status: 403 })
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {
    auth: { persistSession: false },
  })

  const { data, error } = await db.rpc('check_price_publication')
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ commodities_missing_a_price: data })
})
