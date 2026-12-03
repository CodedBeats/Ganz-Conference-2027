-- P2-19b: GANZ's own receipt for each payment, sent alongside Stripe's receipt.
--
-- GANZ isn't registered for GST and issues its own receipts (as it does for webinars), so every
-- payment gets a "Tax receipt" email: the registration payment (members included, on payment), and
-- separately a paid difference to the non-member price (P2-23b), whose email_log row points at the
-- link through difference_payment_id (20261207090000).

alter type public.email_template add value 'payment_receipt';
