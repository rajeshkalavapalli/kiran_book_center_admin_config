// SQL for the dashboard and the reports page.
// Query text only: each entry returns the SQL string, and dashboardDA.js runs it (sql.NAME()).
// Dates are India time: the database stores UTC, so dates are shifted to +05:30 before taking the day.
// A sale is a shop order (counted on the day it was placed, unless cancelled) or a paid quote (counted on the day
// its full payment was recorded, PaidOn). Both feed every sales figure below so the totals agree with the GST summary.

const IST_DATE = (column) => `CAST(SWITCHOFFSET(${column}, '+05:30') AS DATE)`;

// A paid quote line's value with GST (quotes from script 10 on are priced before GST; older ones include it). Needs aliases ri and r.
const QUOTE_LINE_TOTAL = `CASE WHEN r.QuotePricesExclGst = 1 THEN CAST(ri.Qty * ri.QuotedUnitPrice * (1 + ISNULL(ri.GstPercent, 0) / 100.0) AS DECIMAL(14,2)) ELSE ri.Qty * ri.QuotedUnitPrice END`;

module.exports = {
    // Eight result sets: KPIs, low stock, needs attention, recent sales, sales per day (14 days),
    // open-order pipeline, this month vs last month, top sellers this month.
    GET_DASHBOARD: () => {
        return `
            DECLARE @Now DATETIMEOFFSET = SWITCHOFFSET(SYSUTCDATETIME(), '+05:30');
            DECLARE @Today DATE = CAST(@Now AS DATE);
            DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
            DECLARE @LastMonthStart DATE = DATEADD(MONTH, -1, @MonthStart);
            DECLARE @LastMonthSameDay DATE = DATEADD(MONTH, -1, DATEADD(DAY, 1, @Today));
            DECLARE @SalesFrom DATE = CASE WHEN DATEADD(DAY, -13, @Today) < @LastMonthStart THEN DATEADD(DAY, -13, @Today) ELSE @LastMonthStart END;

            -- Sales from the start of last month (or 14 days back, whichever is earlier)
            DECLARE @Sales TABLE (Total DECIMAL(12,2) NOT NULL, SaleDate DATE NOT NULL);
            INSERT INTO @Sales (Total, SaleDate)
            SELECT GrandTotal, ${IST_DATE('PlacedOn')}
            FROM dbo.Orders
            WHERE Status <> 'CANCELLED'
              AND ${IST_DATE('PlacedOn')} >= @SalesFrom
            UNION ALL
            SELECT QuoteTotal, ${IST_DATE('PaidOn')}
            FROM dbo.ProductRequests
            WHERE PaidOn IS NOT NULL
              AND Status <> 'CANCELLED'
              AND ${IST_DATE('PaidOn')} >= @SalesFrom;

            -- 1. KPIs
            SELECT
                (SELECT COUNT(*) FROM @Sales WHERE SaleDate = @Today) AS TodayOrders,
                (SELECT COUNT(*) FROM dbo.Orders WHERE Status = 'PLACED' AND NOT (PaymentMethod = 'RAZORPAY' AND PaymentStatus = 'PENDING')) AS ToConfirm,
                (SELECT COUNT(*) FROM dbo.Orders WHERE Status <> 'CANCELLED' AND PaymentStatus = 'PENDING' AND PaymentMethod = 'UPI_LATER')
                  + (SELECT COUNT(*) FROM dbo.ProductRequests WHERE Status = 'QUOTED' AND AcceptedOn IS NOT NULL) AS PaymentsPending,
                (SELECT COUNT(*) FROM dbo.ProductRequests WHERE Status = 'QUOTED' AND AcceptedOn IS NOT NULL AND PayClaimedOn IS NOT NULL) AS PaymentClaims,
                (SELECT COUNT(*) FROM dbo.Orders o
                 WHERE o.Status <> 'CANCELLED' AND o.PaymentStatus = 'PENDING'
                   AND EXISTS (SELECT 1 FROM dbo.OrderStatusHistory h WHERE h.OrderId = o.OrderId AND h.Status = 'PAYMENT_SENT')) AS OrderPaymentClaims,
                (SELECT COUNT(*) FROM dbo.ProductRequests WHERE Status IN ('SUBMITTED', 'UNDER_REVIEW')) AS NewRequests,
                (SELECT ISNULL(SUM(Total), 0) FROM @Sales WHERE SaleDate >= @MonthStart) AS SalesThisMonth,
                (SELECT ISNULL(SUM(Total), 0) FROM @Sales WHERE SaleDate >= @LastMonthStart AND SaleDate < @LastMonthSameDay) AS SalesLastMonthToDate;

            -- 2. Low stock
            SELECT
                ProductId,
                Title,
                StockQty,
                LowStockAt
            FROM dbo.Products
            WHERE IsActive = 1
              AND StockQty <= LowStockAt
            ORDER BY StockQty, Title;

            -- 3. Needs attention (a customer saying they've paid comes with their method and reference)
            SELECT
                kind,
                id,
                no,
                text,
                amount,
                onDate
            FROM (
                SELECT 'order' AS kind, o.OrderId AS id, o.OrderNo AS no,
                       CASE
                           WHEN o.PaymentStatus = 'PENDING' AND s.ChangedOn IS NOT NULL
                               THEN 'Customer says paid by UPI' + ISNULL(' · ref ' + s.Note, '') + ': check and record payment'
                           WHEN o.Status = 'PLACED' THEN 'New order to confirm'
                           ELSE 'UPI payment not recorded'
                       END AS text,
                       o.GrandTotal AS amount, o.PlacedOn AS onDate
                FROM dbo.Orders o
                OUTER APPLY (
                    SELECT TOP 1 ChangedOn, Note
                    FROM dbo.OrderStatusHistory
                    WHERE OrderId = o.OrderId
                      AND Status = 'PAYMENT_SENT'
                    ORDER BY HistoryId DESC
                ) s
                WHERE (o.Status = 'PLACED' AND NOT (o.PaymentMethod = 'RAZORPAY' AND o.PaymentStatus = 'PENDING')) -- not yet paid online: cancelled by itself if it stays unpaid
                   OR (o.Status <> 'CANCELLED' AND o.PaymentStatus = 'PENDING' AND o.PaymentMethod = 'UPI_LATER')
                UNION ALL
                SELECT 'order', o.OrderId, o.OrderNo, 'Cancelled after payment: refund the customer', p.Paid, o.UpdatedOn
                FROM dbo.Orders o
                CROSS APPLY (SELECT SUM(CASE WHEN Direction = 'IN' THEN Amount ELSE -Amount END) AS Paid FROM dbo.Payments WHERE OrderId = o.OrderId) p
                WHERE o.Status = 'CANCELLED' AND p.Paid > 0
                UNION ALL
                SELECT 'request', RequestId, RequestNo,
                       CASE WHEN RequestType = 'BULK' THEN 'Bulk enquiry: ' + ISNULL(InstitutionName, '') ELSE 'Book request to quote' END,
                       NULL, CreatedOn
                FROM dbo.ProductRequests
                WHERE Status IN ('SUBMITTED', 'UNDER_REVIEW')
                UNION ALL
                SELECT 'request', RequestId, RequestNo,
                       CASE
                           WHEN PayClaimedOn IS NOT NULL
                               THEN 'Customer says paid by ' + CASE PayMethod WHEN 'UPI' THEN 'UPI' ELSE 'bank transfer' END
                                    + ISNULL(' · ref ' + PayClaimRef, '') + ': check and record payment'
                           WHEN PayMethod = 'SHOP' THEN 'Will pay at the shop on collection'
                           ELSE 'Quote accepted, waiting for payment'
                       END,
                       QuoteTotal, ISNULL(PayClaimedOn, AcceptedOn)
                FROM dbo.ProductRequests
                WHERE Status = 'QUOTED' AND AcceptedOn IS NOT NULL
            ) a
            ORDER BY onDate;

            -- 4. Recent sales: shop orders and paid quotes together
            SELECT TOP 6
                Kind,
                Id,
                No,
                Status,
                PaymentStatus,
                Total,
                OnDate,
                CustomerName
            FROM (
                SELECT 'order' AS Kind, o.OrderId AS Id, o.OrderNo AS No, o.Status, o.PaymentStatus, o.GrandTotal AS Total, o.PlacedOn AS OnDate, c.Name AS CustomerName
                FROM dbo.Orders o
                JOIN dbo.Customers c ON c.CustomerId = o.CustomerId
                UNION ALL
                SELECT 'request', r.RequestId, r.RequestNo, r.Status, r.PaymentStatus, r.QuoteTotal, r.PaidOn, ISNULL(c.Name, r.ContactName)
                FROM dbo.ProductRequests r
                LEFT JOIN dbo.Customers c ON c.CustomerId = r.CustomerId
                WHERE r.PaidOn IS NOT NULL
            ) x
            ORDER BY OnDate DESC;

            -- 5. Sales per day for the last 14 days
            SELECT
                CONVERT(CHAR(10), SaleDate, 23) AS date,
                COUNT(*) AS orders,
                SUM(Total) AS total
            FROM @Sales
            WHERE SaleDate > DATEADD(DAY, -14, @Today)
            GROUP BY SaleDate;

            -- 6. Open-order pipeline (shop orders; quotes are followed on the Requests page)
            SELECT
                Status,
                COUNT(*) AS N
            FROM dbo.Orders
            WHERE Status IN ('PLACED', 'CONFIRMED', 'PACKED', 'READY_FOR_PICKUP', 'SHIPPED')
            GROUP BY Status;

            -- 7. This month vs the same days last month
            SELECT
                (SELECT COUNT(*) FROM @Sales WHERE SaleDate >= @MonthStart) AS OrdersThisMonth,
                (SELECT AVG(Total) FROM @Sales WHERE SaleDate >= @MonthStart) AS AvgThisMonth,
                (SELECT COUNT(*) FROM @Sales WHERE SaleDate >= @LastMonthStart AND SaleDate < @LastMonthSameDay) AS OrdersLastMonthToDate,
                (SELECT AVG(Total) FROM @Sales WHERE SaleDate >= @LastMonthStart AND SaleDate < @LastMonthSameDay) AS AvgLastMonth,
                (SELECT ISNULL(SUM(GrandTotal), 0) FROM dbo.Orders WHERE Status <> 'CANCELLED' AND PaymentStatus = 'PENDING')
                  + (SELECT ISNULL(SUM(QuoteTotal), 0) FROM dbo.ProductRequests WHERE Status = 'QUOTED' AND AcceptedOn IS NOT NULL) AS PendingAmount;

            -- 8. Top sellers this month (shop order lines + paid quote lines linked to a catalogue product)
            SELECT TOP 5
                x.ProductId,
                MAX(ISNULL(p.Title, x.Title)) AS Title,
                MAX(p.ProductType) AS ProductType,
                MAX(CASE WHEN p.CategoryId IS NULL THEN 1 ELSE 0 END) AS IsDeleted,
                SUM(x.Qty) AS qty,
                SUM(x.LineTotal) AS total
            FROM (
                SELECT i.ProductId, i.Title, i.Qty, i.LineTotal
                FROM dbo.OrderItems i
                JOIN dbo.Orders o ON o.OrderId = i.OrderId
                WHERE o.Status <> 'CANCELLED'
                  AND ${IST_DATE('o.PlacedOn')} >= @MonthStart
                UNION ALL
                SELECT ri.LinkedProductId, ri.Title, ri.Qty, ${QUOTE_LINE_TOTAL}
                FROM dbo.ProductRequestItems ri
                JOIN dbo.ProductRequests r ON r.RequestId = ri.RequestId
                WHERE r.PaidOn IS NOT NULL
                  AND r.Status <> 'CANCELLED'
                  AND ${IST_DATE('r.PaidOn')} >= @MonthStart
                  AND ri.LinkedProductId IS NOT NULL
                  AND ri.QuotedUnitPrice IS NOT NULL
                  AND ISNULL(ri.IsAvailable, 1) = 1
            ) x
            LEFT JOIN dbo.Products p ON p.ProductId = x.ProductId
            GROUP BY x.ProductId
            ORDER BY total DESC;
        `;
    },

    // The admin screens' "anything new?" check (every ~20 s). Two result sets:
    //   1. the newest status-history id of orders and of requests (every change to an order or request adds a history row)
    //   2. the newest change made by a customer (new order, new request, accepted quote, "I've paid", cancelled...)
    GET_ACTIVITY: () => {
        return `
            SELECT
                ISNULL((SELECT MAX(HistoryId) FROM dbo.OrderStatusHistory), 0) AS OrdersAt,
                ISNULL((SELECT MAX(HistoryId) FROM dbo.RequestStatusHistory), 0) AS RequestsAt;

            SELECT TOP 1
                kind,
                historyId,
                id,
                no,
                status,
                note,
                changedOn,
                customerName
            FROM (
                SELECT TOP 1 'order' AS kind, h.HistoryId AS historyId, o.OrderId AS id, o.OrderNo AS no, h.Status AS status, h.Note AS note, h.ChangedOn AS changedOn, c.Name AS customerName
                FROM dbo.OrderStatusHistory h
                JOIN dbo.Orders o ON o.OrderId = h.OrderId
                LEFT JOIN dbo.Customers c ON c.CustomerId = o.CustomerId
                WHERE h.ChangedByType = 'CUSTOMER'
                ORDER BY h.HistoryId DESC
                UNION ALL
                SELECT TOP 1 'request', h.HistoryId, r.RequestId, r.RequestNo, h.Status, h.Note, h.ChangedOn, ISNULL(c.Name, r.ContactName)
                FROM dbo.RequestStatusHistory h
                JOIN dbo.ProductRequests r ON r.RequestId = h.RequestId
                LEFT JOIN dbo.Customers c ON c.CustomerId = r.CustomerId
                WHERE h.ChangedByType = 'CUSTOMER'
                ORDER BY h.HistoryId DESC
            ) x
            ORDER BY changedOn DESC;
        `;
    },

    // Eight result sets for @From..@To (India dates): totals, sales per day, items sold, sales by category,
    // best sellers, payment split, GST summary by rate, invoice count.
    GET_REPORT: () => {
        return `
            DECLARE @FromD DATE = @From, @ToD DATE = @To;

            -- Sales in the range. Method: the order's payment method, or QUOTE_<how it was paid> for a paid quote.
            DECLARE @Sales TABLE (Total DECIMAL(12,2) NOT NULL, Savings DECIMAL(12,2) NOT NULL, SaleDate DATE NOT NULL, Method VARCHAR(20) NOT NULL);
            INSERT INTO @Sales (Total, Savings, SaleDate, Method)
            SELECT GrandTotal, MrpTotal - Subtotal, ${IST_DATE('PlacedOn')}, PaymentMethod
            FROM dbo.Orders
            WHERE Status <> 'CANCELLED'
              AND ${IST_DATE('PlacedOn')} BETWEEN @FromD AND @ToD
            UNION ALL
            SELECT r.QuoteTotal, 0, ${IST_DATE('r.PaidOn')},
                   'QUOTE_' + ISNULL((SELECT TOP 1 p.Method FROM dbo.Payments p
                                      WHERE p.RequestId = r.RequestId AND p.Direction = 'IN' ORDER BY p.Amount DESC), 'OTHER')
            FROM dbo.ProductRequests r
            WHERE r.PaidOn IS NOT NULL
              AND r.Status <> 'CANCELLED'
              AND ${IST_DATE('r.PaidOn')} BETWEEN @FromD AND @ToD;

            -- Lines sold in the range: shop order lines and the available, priced lines of paid quotes
            DECLARE @Lines TABLE (ProductId UNIQUEIDENTIFIER NULL, Title NVARCHAR(400) NOT NULL, Qty INT NOT NULL, LineTotal DECIMAL(14,2) NOT NULL);
            INSERT INTO @Lines (ProductId, Title, Qty, LineTotal)
            SELECT i.ProductId, i.Title, i.Qty, i.LineTotal
            FROM dbo.OrderItems i
            JOIN dbo.Orders o ON o.OrderId = i.OrderId
            WHERE o.Status <> 'CANCELLED'
              AND ${IST_DATE('o.PlacedOn')} BETWEEN @FromD AND @ToD
            UNION ALL
            SELECT ri.LinkedProductId, ri.Title, ri.Qty, ${QUOTE_LINE_TOTAL}
            FROM dbo.ProductRequestItems ri
            JOIN dbo.ProductRequests r ON r.RequestId = ri.RequestId
            WHERE r.PaidOn IS NOT NULL
              AND r.Status <> 'CANCELLED'
              AND ${IST_DATE('r.PaidOn')} BETWEEN @FromD AND @ToD
              AND ri.QuotedUnitPrice IS NOT NULL
              AND ISNULL(ri.IsAvailable, 1) = 1;

            -- 1. Totals
            SELECT
                COUNT(*) AS OrderCount,
                ISNULL(SUM(Total), 0) AS Sales,
                ISNULL(SUM(Savings), 0) AS SavingsGiven
            FROM @Sales;

            -- 2. Sales per day
            SELECT
                CONVERT(CHAR(10), SaleDate, 23) AS date,
                COUNT(*) AS orders,
                SUM(Total) AS total
            FROM @Sales
            GROUP BY SaleDate;

            -- 3. Items sold
            SELECT
                ISNULL(SUM(Qty), 0) AS ItemsSold
            FROM @Lines;

            -- 4. Sales by top-level category (lines linked to a catalogue product; products deleted since are one group)
            SELECT
                COALESCE(top_c.Name, c.Name, N'Deleted products') AS name,
                SUM(l.Qty) AS qty,
                SUM(l.LineTotal) AS total
            FROM @Lines l
            JOIN dbo.Products p ON p.ProductId = l.ProductId
            LEFT JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
            LEFT JOIN dbo.Categories top_c ON top_c.CategoryId = c.ParentCategoryId
            GROUP BY COALESCE(top_c.Name, c.Name, N'Deleted products')
            ORDER BY total DESC;

            -- 5. Best sellers (catalogue products by product, quote lines not in the catalogue by title)
            SELECT TOP 10
                MAX(ISNULL(p.Title, l.Title)) AS title,
                SUM(l.Qty) AS qty,
                SUM(l.LineTotal) AS total
            FROM @Lines l
            LEFT JOIN dbo.Products p ON p.ProductId = l.ProductId
            GROUP BY ISNULL(CAST(l.ProductId AS NVARCHAR(36)), l.Title)
            ORDER BY total DESC;

            -- 6. Payment split
            SELECT
                Method AS method,
                COUNT(*) AS count,
                SUM(Total) AS total
            FROM @Sales
            GROUP BY Method
            ORDER BY total DESC;

            -- 7. GST summary by rate (from issued invoices)
            SELECT
                l.GstPercent AS rate,
                SUM(l.TaxableValue) AS taxable,
                SUM(l.Cgst) AS cgst,
                SUM(l.Sgst) AS sgst,
                SUM(l.Igst) AS igst,
                SUM(l.LineTotal) AS total
            FROM dbo.InvoiceLines l
            JOIN dbo.Invoices v ON v.InvoiceId = l.InvoiceId
            WHERE v.IsCancelled = 0
              AND ${IST_DATE('v.IssuedOn')} BETWEEN @FromD AND @ToD
            GROUP BY l.GstPercent
            ORDER BY l.GstPercent;

            -- 8. Invoice count
            SELECT
                COUNT(*) AS InvoiceCount
            FROM dbo.Invoices
            WHERE IsCancelled = 0
              AND ${IST_DATE('IssuedOn')} BETWEEN @FromD AND @ToD;
        `;
    },
};
