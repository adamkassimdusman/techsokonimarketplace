CREATE TABLE marketplace_payment_settings (id integer PRIMARY KEY CHECK(id=1), inspection_fee_kes integer NOT NULL CHECK(inspection_fee_kes BETWEEN 1 AND 100000));
INSERT INTO marketplace_payment_settings VALUES(1,300);
CREATE TABLE listing_inspection_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), listing_id uuid NOT NULL REFERENCES listings(id), seller_id uuid NOT NULL REFERENCES users(id),
 amount_kes integer NOT NULL CHECK(amount_kes>0), external_reference text UNIQUE NOT NULL, provider_reference text UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','unknown','failed','paid')),
 receipt text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz
);
CREATE UNIQUE INDEX one_open_listing_payment ON listing_inspection_payments(listing_id) WHERE status IN ('pending','unknown','paid');
ALTER TABLE marketplace_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE listing_inspection_payments ENABLE ROW LEVEL SECURITY;
INSERT INTO migrations VALUES(10);
