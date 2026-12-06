-- ==============================================================================
-- Migration: 20261206_indiapost_barcode_pools.sql
-- Description:
--   Seeds ZARISH's official India Post Customer Self Service allotted barcode
--   ranges (Customer ID: 1511058312, Allocation Date: 07 Oct 2026) into
--   public.store_policies so Admin booking & label printing sequentially assign
--   official 13-character UPU S10 check-digit barcodes without duplicates:
--     1. Business Parcel (Contract 41177372): CX 7531054 - 7536053 (5,000)
--     2. Speed Post Inland Parcel (Contract 41999655): EY 59339690 - 59344689 (5,000)
-- ==============================================================================

INSERT INTO public.store_policies (slug, title, content, updated_at)
VALUES
  (
    'indiapost-barcode-pool-bp',
    'India Post Official Barcode Pool — Business Parcel (CX)',
    '{
      "serviceType": "BP",
      "label": "Business Parcel",
      "customerId": "1511058312",
      "contractNo": "41177372",
      "requestId": "BRC7257884895",
      "prefix": "CX",
      "countryCode": "IN",
      "startSerial": 7531054,
      "endSerial": 7536053,
      "nextSerial": 7531054,
      "allocationDate": "2026-10-07",
      "lastAllocatedBarcode": null,
      "lastAllocatedOrderNumber": null,
      "lastAllocatedAt": null
    }'::jsonb,
    NOW()
  ),
  (
    'indiapost-barcode-pool-sp',
    'India Post Official Barcode Pool — Speed Post (EY)',
    '{
      "serviceType": "SP",
      "label": "Speed Post (Inland Parcel)",
      "customerId": "1511058312",
      "contractNo": "41999655",
      "requestId": "BRC5627553978",
      "prefix": "EY",
      "countryCode": "IN",
      "startSerial": 59339690,
      "endSerial": 59344689,
      "nextSerial": 59339690,
      "allocationDate": "2026-10-07",
      "lastAllocatedBarcode": null,
      "lastAllocatedOrderNumber": null,
      "lastAllocatedAt": null
    }'::jsonb,
    NOW()
  )
ON CONFLICT (slug) DO NOTHING;
