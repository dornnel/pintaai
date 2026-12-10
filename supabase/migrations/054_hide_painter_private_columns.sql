-- Apply only after the site that selects explicit painter columns is live.
-- Painter rows are public, so privacy has to be per column. New columns need their own GRANT.
DO $$
DECLARE
  visible text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO visible
  FROM information_schema.columns
  WHERE table_schema = 'pintae' AND table_name = 'painters'
    AND column_name NOT IN ('cpf', 'full_address', 'document_photo_url', 'selfie_with_doc_url', 'kyc_rejection_reason');
  REVOKE SELECT ON pintae.painters FROM anon, authenticated;
  EXECUTE format('GRANT SELECT (%s) ON pintae.painters TO anon, authenticated', visible);
END
$$;
