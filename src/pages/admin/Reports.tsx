import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { downloadCsv } from '../../lib/csv'
import { dateTime, formatKg, formatUGX } from '../../lib/format'
import type { BulkOfferReportRow, ExecutiveSummaryRow, FarmerSettlementReportRow, InventoryRow, KycAuditRow, NotificationDispatchRow, RevenueRow, StockMovementReportRow, TradeVolumeRow, TransactionLogRow } from '../../lib/types'

type Report = 'inventory' | 'revenue' | 'movements' | 'farmers' | 'summary' | 'kyc' | 'transactions' | 'notifications' | 'bulk_offers'


/** A calendar day in Kampala as YYYY-MM-DD, `daysAgo` days back. */
const kampalaDay = (daysAgo = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(Date.now() - daysAgo * 86_400_000))

const causeLabel = (t: string) => t.replace(/_/g, ' ')

function Cells({ children, right }: { children: ReactNode; right?: boolean }) {
  return <TableCell align={right ? 'right' : 'left'} sx={{ whiteSpace: 'nowrap' }}>{children}</TableCell>
}

export default function Reports() {
  const [report, setReport] = useState<Report>('inventory')

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h3" component="h2">Reports</Typography>
        <Typography variant="body2" color="text.secondary">
          Read-only figures from the ledgers, with a CSV download for each. Dates are Kampala days.
        </Typography>
      </Box>
      <Tabs value={report} onChange={(_, v: Report) => setReport(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
        <Tab value="inventory" label="Inventory" />
        <Tab value="revenue" label="Revenue" />
        <Tab value="movements" label="Stock movements" />
        <Tab value="farmers" label="Farmer settlements" />
        <Tab value="summary" label="Executive summary" />
        <Tab value="kyc" label="KYC audit trail" />
        <Tab value="transactions" label="Transaction log" />
        <Tab value="notifications" label="Notifications" />
        <Tab value="bulk_offers" label="Bulk offers" />
      </Tabs>
      {report === 'inventory' && <Inventory />}
      {report === 'revenue' && <Revenue />}
      {report === 'movements' && <StockMovements />}
      {report === 'farmers' && <FarmerSettlements />}
      {report === 'summary' && <ExecutiveSummary />}
      {report === 'kyc' && <KycTrail />}
      {report === 'transactions' && <TransactionLog />}
      {report === 'notifications' && <NotificationDispatch />}
      {report === 'bulk_offers' && <BulkOfferReport />}
    </Stack>
  )
}

/** The date range every dated report shares. */
function useRange() {
  const [from, setFrom] = useState(() => kampalaDay(29))
  const [to, setTo] = useState(() => kampalaDay(0))
  const valid = from !== '' && to !== '' && from <= to
  const picker = (
    <Stack direction="row" spacing={2} data-print="hide">
      <TextField label="From" type="date" size="small" value={from} onChange={(e) => setFrom(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <TextField label="To" type="date" size="small" value={to} onChange={(e) => setTo(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
    </Stack>
  )
  return { from, to, valid, picker }
}

// ---------------------------------------------------------------------------

function Inventory() {
  const [rows, setRows] = useState<InventoryRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.rpc('report_inventory'),
      supabase.from('hubs').select('id, name'),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, h, c]) => {
      if (!active) return
      setError((r.error ?? h.error ?? c.error)?.message ?? null)
      setRows((r.data ?? []) as InventoryRow[])
      setNames(new Map([...(h.data ?? []), ...(c.data ?? [])].map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const totals = useMemo(() => {
    const t = { luba: 0, farmer: 0, investor: 0, reserved: 0, quarantined: 0, transit: 0, total: 0 }
    for (const r of rows) {
      t.luba += r.luba_available; t.farmer += r.farmer_available; t.investor += r.investor_available
      t.reserved += r.investor_reserved + r.other_reserved; t.quarantined += r.quarantined
      t.transit += r.in_transit; t.total += r.total_grams
    }
    return t
  }, [rows])

  const exportCsv = () => downloadCsv(`luba-inventory-${kampalaDay()}.csv`, [
    ['Hub', 'Commodity', 'Luba available (kg)', 'Farmer available (kg)', 'Investor available (kg)',
      'Reserved (kg)', 'Quarantined (kg)', 'In transit (kg)', 'Total (kg)'],
    ...rows.map((r) => [names.get(r.hub_id), names.get(r.commodity_id), r.luba_available / 1000, r.farmer_available / 1000,
      r.investor_available / 1000, (r.investor_reserved + r.other_reserved) / 1000, r.quarantined / 1000,
      r.in_transit / 1000, r.total_grams / 1000]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
        <Typography variant="body2" color="text.secondary">Stock at every hub right now, by who owns it and its state.</Typography>
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {!loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stock is held at any hub.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Hub</Cells><Cells>Commodity</Cells>
                <Cells right>Luba</Cells><Cells right>Farmers</Cells><Cells right>Investors</Cells>
                <Cells right>Reserved</Cells><Cells right>Quarantined</Cells><Cells right>In transit</Cells><Cells right>Total</Cells>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.hub_id}-${r.commodity_id}`}>
                  <Cells>{names.get(r.hub_id)}</Cells><Cells>{names.get(r.commodity_id)}</Cells>
                  <Cells right>{formatKg(r.luba_available)}</Cells><Cells right>{formatKg(r.farmer_available)}</Cells>
                  <Cells right>{formatKg(r.investor_available)}</Cells>
                  <Cells right>{formatKg(r.investor_reserved + r.other_reserved)}</Cells>
                  <Cells right>{r.quarantined > 0 ? <Chip size="small" color="warning" label={formatKg(r.quarantined)} /> : formatKg(0)}</Cells>
                  <Cells right>{formatKg(r.in_transit)}</Cells>
                  <Cells right><strong>{formatKg(r.total_grams)}</strong></Cells>
                </TableRow>
              ))}
              <TableRow>
                <Cells><strong>All hubs</strong></Cells><Cells>{' '}</Cells>
                <Cells right><strong>{formatKg(totals.luba)}</strong></Cells><Cells right><strong>{formatKg(totals.farmer)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.investor)}</strong></Cells><Cells right><strong>{formatKg(totals.reserved)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.quarantined)}</strong></Cells><Cells right><strong>{formatKg(totals.transit)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.total)}</strong></Cells>
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function Revenue() {
  const { from, to, valid, picker } = useRange()
  const [revenue, setRevenue] = useState<RevenueRow[]>([])
  const [volume, setVolume] = useState<TradeVolumeRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void Promise.all([
      supabase.rpc('report_revenue', { _from: from, _to: to }),
      supabase.rpc('report_trade_volume', { _from: from, _to: to }),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, v, c]) => {
      if (!active) return
      setError((r.error ?? v.error ?? c.error)?.message ?? null)
      setRevenue((r.data ?? []) as RevenueRow[])
      setVolume((v.data ?? []) as TradeVolumeRow[])
      setNames(new Map((c.data ?? []).map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const total = revenue.reduce((s, r) => s + Number(r.revenue_ugx), 0)
  const byCause = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of revenue) m.set(r.entry_type, (m.get(r.entry_type) ?? 0) + Number(r.revenue_ugx))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [revenue])

  const exportCsv = () => downloadCsv(`luba-revenue-${from}-to-${to}.csv`, [
    ['Day', 'Posted to', 'Caused by', 'Revenue (UGX)', 'Entries'],
    ...revenue.map((r) => [r.day, r.source, r.entry_type, r.revenue_ugx, r.entries]),
    [],
    ['Commodity', 'Side', 'Trades', 'Kilograms', 'Value before fee (UGX)', 'Fees (UGX)'],
    ...volume.map((v) => [names.get(v.commodity_id), v.side, v.trades, v.grams / 1000, v.gross_ugx, v.fee_ugx]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={revenue.length === 0 && volume.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {valid && !loading && !error && (
        <>
          <Paper sx={{ p: 2 }}>
            <Typography variant="body2" color="text.secondary">Income in this period</Typography>
            <Typography variant="h2" component="p">{formatUGX(total)}</Typography>
            {byCause.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 1 }}>
                {byCause.map(([cause, ugx]) => (
                  <Chip key={cause} size="small" variant="outlined" label={`${causeLabel(cause)}: ${formatUGX(ugx)}`} />
                ))}
              </Stack>
            )}
          </Paper>

          <Typography variant="subtitle1">Trades in this period</Typography>
          {volume.length === 0 ? (
            <Paper sx={{ p: 3 }}><Typography color="text.secondary">No trades were executed in this period.</Typography></Paper>
          ) : (
            <TableContainer component={Paper}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <Cells>Commodity</Cells><Cells>Side</Cells><Cells right>Trades</Cells>
                    <Cells right>Quantity</Cells><Cells right>Value before fee</Cells><Cells right>Fees</Cells>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {volume.map((v) => (
                    <TableRow key={`${v.commodity_id}-${v.side}`}>
                      <Cells>{names.get(v.commodity_id)}</Cells><Cells>{v.side === 'buy' ? 'Investors bought' : 'Investors sold'}</Cells>
                      <Cells right>{v.trades}</Cells><Cells right>{formatKg(v.grams)}</Cells>
                      <Cells right>{formatUGX(v.gross_ugx)}</Cells><Cells right>{formatUGX(v.fee_ugx)}</Cells>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          <Typography variant="subtitle1">Income by day</Typography>
          {revenue.length === 0 ? (
            <Paper sx={{ p: 3 }}><Typography color="text.secondary">No income was posted in this period.</Typography></Paper>
          ) : (
            <TableContainer component={Paper}>
              <Table size="small">
                <TableHead>
                  <TableRow><Cells>Day</Cells><Cells>Caused by</Cells><Cells>Posted to</Cells><Cells right>Entries</Cells><Cells right>Income</Cells></TableRow>
                </TableHead>
                <TableBody>
                  {revenue.map((r) => (
                    <TableRow key={`${r.day}-${r.source}-${r.entry_type}`}>
                      <Cells>{r.day}</Cells><Cells>{causeLabel(r.entry_type)}</Cells><Cells>{causeLabel(r.source)}</Cells>
                      <Cells right>{r.entries}</Cells><Cells right>{formatUGX(r.revenue_ugx)}</Cells>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

const decisionColor = { approved: 'success', rejected: 'error', pending: 'default' } as const

function KycTrail() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<KycAuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_kyc_audit', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as KycAuditRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-kyc-audit-${from}-to-${to}.csv`, [
    ['Submitted', 'Applicant', 'Email', 'Type', 'Decision', 'Decided', 'Decided by', 'Note', 'Identity check reference'],
    ...rows.map((r) => [r.submitted_at, r.applicant_name, r.applicant_email, r.applicant_type, r.status, r.reviewed_at,
      r.reviewer_name, r.review_note, r.nira_verification_id]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No identity checks were submitted in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Submitted</Cells><Cells>Applicant</Cells><Cells>Decision</Cells><Cells>Decided</Cells><Cells>By</Cells><TableCell>Note</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.submission_id}>
                  <Cells>{dateTime(r.submitted_at)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.applicant_name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.applicant_email} · {r.applicant_type}</Typography>
                  </TableCell>
                  <Cells><Chip size="small" color={decisionColor[r.status]} label={r.status} /></Cells>
                  <Cells>{r.reviewed_at ? dateTime(r.reviewed_at) : '—'}</Cells>
                  <Cells>{r.reviewer_name ?? '—'}</Cells>
                  <TableCell>{r.review_note ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function TransactionLog() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<TransactionLogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_transaction_log', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as TransactionLogRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-transaction-log-${from}-to-${to}.csv`, [
    ['Date', 'Entry ID', 'Line ID', 'Type', 'Reference', 'Memo', 'Account', 'Owner', 'Owner email', 'Debit (UGX)', 'Credit (UGX)'],
    ...rows.map((r) => [r.created_at, r.entry_id, r.line_id, r.entry_type, r.reference, r.memo, r.account_type, r.owner_name, r.owner_email, r.debit_ugx, r.credit_ugx]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Full money ledger (journal lines) for the period. Read-only export for audit/regulatory review.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transactions in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <Cells>Date</Cells><Cells>Type</Cells><Cells>Account</Cells><Cells>Owner</Cells>
                <Cells>Reference</Cells><Cells right>Debit</Cells><Cells right>Credit</Cells><TableCell>Memo</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.line_id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <Cells>{causeLabel(r.entry_type)}</Cells>
                  <Cells>{causeLabel(r.account_type)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.owner_name ?? '—'}</Typography>
                    {r.owner_email && <Typography variant="caption" color="text.secondary">{r.owner_email}</Typography>}
                  </TableCell>
                  <Cells>{r.reference ?? '—'}</Cells>
                  <Cells right>{r.debit_ugx ? formatUGX(r.debit_ugx) : ''}</Cells>
                  <Cells right>{r.credit_ugx ? formatUGX(r.credit_ugx) : ''}</Cells>
                  <TableCell sx={{ maxWidth: 260 }}>{r.memo ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

const notifColor = { sent: 'success', pending: 'warning', sending: 'info', failed: 'error' } as const

function NotificationDispatch() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<NotificationDispatchRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_notification_dispatch', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as NotificationDispatchRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-notifications-${from}-to-${to}.csv`, [
    ['Created', 'Recipient', 'Contact', 'Channel', 'Template', 'Status', 'Attempts', 'Sent at', 'Provider ref', 'Last error'],
    ...rows.map((r) => [r.created_at, r.recipient_name, r.recipient_contact, r.channel, r.template, r.status, r.attempts, r.sent_at, r.provider_reference, r.last_error]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Notification dispatch log (SMS/email outbox). Read-only.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No notifications in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <Cells>Created</Cells><Cells>Recipient</Cells><Cells>Channel</Cells><Cells>Template</Cells>
                <Cells>Status</Cells><Cells right>Attempts</Cells><Cells>Sent</Cells><TableCell>Last error</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.recipient_name ?? '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.recipient_contact ?? ''}</Typography>
                  </TableCell>
                  <Cells>{r.channel}</Cells><Cells>{r.template}</Cells>
                  <Cells><Chip size="small" color={(notifColor as Record<string, 'success'|'warning'|'info'|'error'>)[r.status] ?? 'default'} label={r.status} /></Cells>
                  <Cells right>{r.attempts}</Cells>
                  <Cells>{r.sent_at ? dateTime(r.sent_at) : '—'}</Cells>
                  <TableCell sx={{ maxWidth: 260 }}>{r.last_error ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function BulkOfferReport() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<BulkOfferReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_bulk_offers', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as BulkOfferReportRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-bulk-offers-${from}-to-${to}.csv`, [
    ['Created', 'Status', 'Buyer', 'Email', 'Commodity', 'Hub', 'Quantity (kg)', 'Offer UGX/kg', 'Notes', 'Admin note', 'Decided at'],
    ...rows.map((r) => [r.created_at, r.status, r.buyer_name, r.buyer_email, r.commodity_name, r.hub_name, r.quantity_grams / 1000, r.offered_price_per_kg_ugx, r.notes, r.admin_note, r.decided_at]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No bulk offers in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Created</Cells><Cells>Buyer</Cells><Cells>Commodity</Cells><Cells>Hub</Cells>
                <Cells right>Quantity</Cells><Cells right>Offer / kg</Cells><Cells>Status</Cells><Cells>Decided</Cells><TableCell>Note</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <TableCell><Typography variant="body2">{r.buyer_name}</Typography><Typography variant="caption" color="text.secondary">{r.buyer_email}</Typography></TableCell>
                  <Cells>{r.commodity_name}</Cells><Cells>{r.hub_name ?? 'Any'}</Cells>
                  <Cells right>{formatKg(r.quantity_grams)}</Cells><Cells right>{formatUGX(r.offered_price_per_kg_ugx)}</Cells>
                  <Cells><Chip size="small" label={r.status.replace('_', ' ')} color={r.status === 'accepted' ? 'success' : r.status === 'rejected' ? 'error' : r.status === 'pending' ? 'warning' : 'default'} /></Cells>
                  <Cells>{r.decided_at ? dateTime(r.decided_at) : '—'}</Cells>
                  <TableCell>{r.admin_note ?? r.notes ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function StockMovements() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<StockMovementReportRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void Promise.all([
      supabase.rpc('report_stock_movements', { _from: from, _to: to }),
      supabase.from('hubs').select('id, name'),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, h, c]) => {
      if (!active) return
      setError((r.error ?? h.error ?? c.error)?.message ?? null)
      setRows((r.data ?? []) as StockMovementReportRow[])
      setNames(new Map([...(h.data ?? []), ...(c.data ?? [])].map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const totals = useMemo(() => rows.reduce((t, r) => ({
    in: t.in + Number(r.grams_in), out: t.out + Number(r.grams_out), moves: t.moves + Number(r.movements),
  }), { in: 0, out: 0, moves: 0 }), [rows])

  const exportCsv = () => downloadCsv(`luba-stock-movements-${from}-to-${to}.csv`, [
    ['Day', 'Hub', 'Commodity', 'Movement', 'Owner', 'State', 'Movements', 'Kg in', 'Kg out'],
    ...rows.map((r) => [r.day, names.get(r.hub_id), names.get(r.commodity_id), r.movement_type, r.owner_kind, r.state, r.movements, r.grams_in / 1000, r.grams_out / 1000]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Stock movement ledger grouped by day, hub, commodity, movement type, owner and state. Use this for hub throughput and movement review.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stock movements in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Box><Typography variant="body2" color="text.secondary">Movements</Typography><Typography variant="h6">{totals.moves}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Quantity in</Typography><Typography variant="h6">{formatKg(totals.in)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Quantity out</Typography><Typography variant="h6">{formatKg(totals.out)}</Typography></Box>
            </Stack>
          </Paper>
          <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <Cells>Day</Cells><Cells>Hub</Cells><Cells>Commodity</Cells><Cells>Movement</Cells>
                  <Cells>Owner</Cells><Cells>State</Cells><Cells right>Count</Cells><Cells right>Kg in</Cells><Cells right>Kg out</Cells>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={`${r.day}-${r.hub_id}-${r.commodity_id}-${r.movement_type}-${r.owner_kind}-${r.state}-${i}`}>
                    <Cells>{r.day}</Cells>
                    <Cells>{names.get(r.hub_id) ?? r.hub_id}</Cells>
                    <Cells>{names.get(r.commodity_id) ?? r.commodity_id}</Cells>
                    <Cells>{causeLabel(r.movement_type)}</Cells>
                    <Cells>{r.owner_kind}</Cells>
                    <Cells>{r.state}</Cells>
                    <Cells right>{r.movements}</Cells>
                    <Cells right>{r.grams_in ? formatKg(r.grams_in) : ''}</Cells>
                    <Cells right>{r.grams_out ? formatKg(r.grams_out) : ''}</Cells>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function FarmerSettlements() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<FarmerSettlementReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_farmer_settlements', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as FarmerSettlementReportRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const totals = useMemo(() => rows.reduce((t, r) => ({
    delivered: t.delivered + Number(r.delivered_grams),
    accepted: t.accepted + Number(r.accepted_grams),
    paid: t.paid + Number(r.payouts_paid_ugx),
    pending: t.pending + Number(r.payouts_pending_ugx),
  }), { delivered: 0, accepted: 0, paid: 0, pending: 0 }), [rows])

  const exportCsv = () => downloadCsv(`luba-farmer-settlements-${from}-to-${to}.csv`, [
    ['Farmer', 'Phone', 'Lots', 'Outright', 'Consignment', 'Delivered (kg)', 'Accepted (kg)', 'Rejected (kg)', 'Quarantined (kg)', 'Paid out (UGX)', 'Paid payouts', 'Pending payouts (UGX)', 'Last delivery'],
    ...rows.map((r) => [r.farmer_name, r.farmer_phone, r.lots_received, r.outright_lots, r.consignment_lots, r.delivered_grams / 1000, r.accepted_grams / 1000, r.rejected_grams / 1000, r.quarantined_grams / 1000, r.payouts_paid_ugx, r.payouts_paid_count, r.payouts_pending_ugx, r.last_delivery_at]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Farmer deliveries and payout status for the selected period. "Pending payouts" shows amounts currently requested/approved but not yet paid.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No farmer deliveries or payouts in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Box><Typography variant="body2" color="text.secondary">Delivered</Typography><Typography variant="h6">{formatKg(totals.delivered)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Accepted</Typography><Typography variant="h6">{formatKg(totals.accepted)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Paid out</Typography><Typography variant="h6">{formatUGX(totals.paid)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Pending payouts</Typography><Typography variant="h6">{formatUGX(totals.pending)}</Typography></Box>
            </Stack>
          </Paper>
          <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <Cells>Farmer</Cells><Cells right>Lots</Cells><Cells right>Outright</Cells><Cells right>Consignment</Cells>
                  <Cells right>Delivered</Cells><Cells right>Accepted</Cells><Cells right>Rejected</Cells><Cells right>Quarantined</Cells>
                  <Cells right>Paid out</Cells><Cells right>Pending</Cells><Cells>Last delivery</Cells>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.farmer_id}>
                    <TableCell>
                      <Typography variant="body2">{r.farmer_name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.farmer_phone ?? ''}</Typography>
                    </TableCell>
                    <Cells right>{r.lots_received}</Cells>
                    <Cells right>{r.outright_lots}</Cells>
                    <Cells right>{r.consignment_lots}</Cells>
                    <Cells right>{formatKg(r.delivered_grams)}</Cells>
                    <Cells right>{formatKg(r.accepted_grams)}</Cells>
                    <Cells right>{formatKg(r.rejected_grams)}</Cells>
                    <Cells right>{formatKg(r.quarantined_grams)}</Cells>
                    <Cells right>{formatUGX(r.payouts_paid_ugx)}</Cells>
                    <Cells right>{r.payouts_pending_ugx ? formatUGX(r.payouts_pending_ugx) : '—'}</Cells>
                    <Cells>{r.last_delivery_at ? dateTime(r.last_delivery_at) : '—'}</Cells>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </Stack>
  )
}

// ---------------------------------------------------------------------------

function ExecutiveSummary() {
  const { from, to, valid, picker } = useRange()
  const [row, setRow] = useState<ExecutiveSummaryRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_executive_summary', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRow(((data ?? []) as ExecutiveSummaryRow[])[0] ?? null)
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => {
    if (!row) return
    downloadCsv(`luba-executive-summary-${from}-to-${to}.csv`, [
      ['Metric', 'Value'],
      ['Period from', row.period_from], ['Period to', row.period_to],
      ['Total investors', row.total_investors], ['New investors (period)', row.new_investors],
      ['KYC pending (now)', row.kyc_pending], ['KYC approved (period)', row.kyc_approved],
      ['Deposits approved (count)', row.deposits_approved_count], ['Deposits approved (UGX)', row.deposits_approved_ugx],
      ['Withdrawals paid (count)', row.withdrawals_paid_count], ['Withdrawals paid (UGX)', row.withdrawals_paid_ugx],
      ['Trades executed', row.trades_count], ['Buy volume (kg)', row.trade_buy_grams / 1000],
      ['Sell volume (kg)', row.trade_sell_grams / 1000], ['Trade gross (UGX)', row.trade_gross_ugx],
      ['Trade fees (UGX)', row.trade_fees_ugx], ['Total revenue (UGX)', row.revenue_ugx],
      ['Inventory on hand (kg)', row.inventory_grams / 1000], ['Active commodities', row.active_commodities], ['Active hubs', row.active_hubs],
    ])
  }

  const cards = row ? [
    { label: 'Total investors', value: String(row.total_investors), note: `${row.new_investors} new in period` },
    { label: 'KYC', value: String(row.kyc_approved), note: `${row.kyc_pending} pending now` },
    { label: 'Deposits approved', value: formatUGX(row.deposits_approved_ugx), note: `${row.deposits_approved_count} deposits` },
    { label: 'Withdrawals paid', value: formatUGX(row.withdrawals_paid_ugx), note: `${row.withdrawals_paid_count} payouts` },
    { label: 'Trades executed', value: String(row.trades_count), note: `${formatKg(row.trade_buy_grams)} bought / ${formatKg(row.trade_sell_grams)} sold` },
    { label: 'Trade value / fees', value: formatUGX(row.trade_gross_ugx), note: `${formatUGX(row.trade_fees_ugx)} fees` },
    { label: 'Total revenue', value: formatUGX(row.revenue_ugx), note: 'Fees + storage charges (net of reversals)' },
    { label: 'Inventory on hand', value: formatKg(row.inventory_grams), note: `${row.active_hubs} hubs, ${row.active_commodities} active commodities` },
  ] : []

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={!row}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Executive/funder summary for the selected period. Figures are read-only and derived from ledgers and platform records.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {row && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1fr 1fr 1fr 1fr' } }}>
          {cards.map((c) => (
            <Paper key={c.label} sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary">{c.label}</Typography>
              <Typography variant="h5" component="p" sx={{ mt: 0.5 }}>{c.value}</Typography>
              <Typography variant="caption" color="text.secondary">{c.note}</Typography>
            </Paper>
          ))}
        </Box>
      )}
    </Stack>
  )
}
