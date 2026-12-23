import { useState } from 'react'
import { Box, Stack, Tab, Tabs, Typography } from '@mui/material'
import { Inventory } from './reports/Inventory'
import { Revenue } from './reports/Revenue'
import { KycTrail } from './reports/KycTrail'
import { TransactionLog } from './reports/TransactionLog'
import { NotificationDispatch } from './reports/NotificationDispatch'
import { BulkOfferReport } from './reports/BulkOfferReport'
import { MarketplaceTrades } from './reports/MarketplaceTrades'
import { BuybackReport } from './reports/BuybackReport'
import { StockMovements } from './reports/StockMovements'
import { FarmerSettlements } from './reports/FarmerSettlements'
import { ExecutiveSummary } from './reports/ExecutiveSummary'

type Report = 'inventory' | 'revenue' | 'movements' | 'farmers' | 'summary' | 'kyc' | 'transactions' | 'notifications' | 'bulk_offers' | 'marketplace' | 'buybacks'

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
        <Tab value="marketplace" label="Marketplace trades" />
        <Tab value="buybacks" label="Buy-backs" />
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
      {report === 'marketplace' && <MarketplaceTrades />}
      {report === 'buybacks' && <BuybackReport />}
    </Stack>
  )
}
