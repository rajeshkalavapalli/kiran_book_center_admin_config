# kiran book center admin config

# V0.1.20
- Waits for a sleeping database to wake up (Azure SQL auto-pause) for up to about a minute instead of failing the first request
- Reads are tried again after a dropped connection; writes are never sent twice

# V0.1.19
- The same title from another author, publisher, edition, year, class, board or language is accepted; only an exact repeat is refused
- The web link is made by itself and stays the same when a product is edited
- Products save FreeShipping; quote lines save the MRP and discount, and the price is worked out from them
- Needs database script 12_shipping_and_quote_discount.sql

# V0.1.18
- Settings: online payment (Razorpay) can be switched on and off
- An online order that is not paid yet can't be confirmed or packed, and stays out of Needs attention
- New: POST /admin/orders/:orderId/refund records a refund; a cancelled order the customer had paid for shows under Needs attention until then
- A quote paid online gets its GST invoice at the shop's first step on it
- Live pop-up says when a customer paid online

# V0.1.17
- Orders return PaymentSentOn and PaymentSentRef when the customer says they've paid by UPI
- Dashboard: these orders show under Needs attention with the reference, count in "customers say paid", and bring up the live pop-up

# V0.1.16
- Security update of an indirect package (cross-spawn)
- Removed a crash file (bash.exe.stackdump) that was committed by mistake

# V0.1.15
- Deleting a category now also deletes its sub-categories, and a home page shelf that uses it no longer blocks it: the shelf stays off the website until another category is picked

# V0.1.14
- Any product can now be deleted, even one already ordered: it leaves the shop and the admin, while old orders, invoices and reports keep it (needs database script 11_delete_products.sql)
- DELETE /admin/categories/:categoryId can delete the category's products with it (deleteProducts)
- Reports: sales of products deleted since show under "Deleted products"

# V0.1.13
- New: DELETE /admin/products/:productId deletes a product with its photos and stock history; refused if it is part of an order or a customer request (hide it instead)

# V0.1.12
- DELETE /admin/categories/:categoryId can move the category's products to another category first (moveTo) and optionally hide them on the website (hideProducts), all in one step; products are never deleted

# V0.1.11
- New: DELETE /admin/categories/:categoryId deletes an empty category (no sub-categories, no products including hidden ones, not used by a home shelf); otherwise it explains what to move first. Audited and the website menu updates

# V0.1.10
- New: GET /admin/activity returns a stamp that changes whenever any order or request changes, and the latest thing a customer did (new order, new request, accepted quote, chose how to pay, says paid, cancelled)

# V0.1.9
- Quotes are priced before GST: GST is worked out per line and added, total = items + GST + delivery (QuoteGstTotal saved)
- GST invoices for these quotes take the GST on top of the quoted prices; older quotes keep working as before
- Dashboard and reports value quote lines with GST included
- Needs database script 10_quote_gst.sql

# V0.1.8
- Paid quotes now count as sales on the day their payment is recorded: dashboard sales, orders, average, 14-day chart, month comparison, top sellers and recent sales
- Reports include paid quotes in total sales, orders, items sold, sales per day, sales by category, best sellers and the payment split (Quotes · UPI / bank / cash)
- Customer list order count and total spent include paid quotes
- Recording the full payment on a request saves its paid date (PaidOn)
- Dashboard needs-attention shows when a customer says they've paid (method and reference) or will pay at the shop; new paymentClaims count
- Request list and detail return the customer's payment choice and their "I've paid" note
- Needs database script 09_request_payment_choice.sql

# V0.1.7
- Fixed: saving home page shelves failed whenever a new shelf had been added

# V0.1.6
- Home page shelves: list, preview and save (GET /home-shelves, POST /home-shelves/preview, PUT /home-shelves)
- Checks each shelf (title, what fills it, category, price limit, 4 to 20 products), up to 8 shelves, saved together in one transaction and audited
- Saving shelves refreshes open website pages; a clear message if script 08_home_shelves.sql has not been run

# V0.1.5
- Every save customers can see bumps a content version so open website pages refresh: products, photos, stock, categories (catalogue), home page hero (home), shop settings and delivery charges (settings)
- A failed or missing content version update never blocks the owner's save

# V0.1.4
- New HomePage module: get and save the home page hero (up to 3 slots, one product each, chosen photo)
- Checks: no product twice, only products shown on the website, photo must belong to the product
- Clear message when the hero database script (06_home_hero.sql) has not been run yet

# V0.1.3
- kiran book center admin config (admin API) created
- Owner sign-in with lockout after repeated wrong passwords
- Products and categories with photo uploads, discount or net price, GST % and HSN

# V0.1.2
- Stock movements with a full stock ledger; stock never goes below zero
- Order life cycle: confirm, pack, ship, deliver, pickup, cancel with stock returned
- Payments: UPI, bank transfer, cash and cash on delivery, including part payments

# V0.1.1
- GST invoices: CGST and SGST within Andhra Pradesh, IGST for other states, gap-free numbers per financial year
- Book requests and school/college enquiries: review, quote, reject, payment, dispatch
- Customers: details, history, password reset, block or unblock
- Dashboard and reports in India time, shop settings and delivery zones

# V0.1.0
- Every owner action recorded in an audit log
- Code structure: index, handler, service, DA and sql files for every module
