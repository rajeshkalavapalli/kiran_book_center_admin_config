// SQL for the website's home page: the hero (3 products and photos the owner picks) and the shelves (rows of products).
// Query text only: each entry returns the SQL string, and homePageDA.js runs it (sql.NAME()).
module.exports = {
    // Two result sets: the chosen slots with their products, then every photo of those products.
    GET_HERO_SLOTS: () => {
        return `
            SELECT
                h.SlotNumber,
                h.ProductId,
                h.ImageKey,
                h.UpdatedOn,
                p.Title,
                p.Slug,
                p.Author,
                p.ProductType,
                p.StockQty,
                p.IsActive
            FROM dbo.HomeHeroSlots h
            JOIN dbo.Products p ON p.ProductId = h.ProductId
            ORDER BY h.SlotNumber;

            SELECT
                i.ProductId,
                i.StorageKey
            FROM dbo.ProductImages i
            JOIN dbo.HomeHeroSlots h ON h.ProductId = i.ProductId
            ORDER BY i.ProductId, i.IsPrimary DESC, i.SortOrder;
        `;
    },

    GET_PRODUCT_FOR_HERO: () => {
        return `
            SELECT
                ProductId,
                Title,
                IsActive
            FROM dbo.Products
            WHERE ProductId = @ProductId
        `;
    },

    GET_PRODUCT_IMAGE_KEYS: () => {
        return `
            SELECT
                StorageKey
            FROM dbo.ProductImages
            WHERE ProductId = @ProductId
            ORDER BY IsPrimary DESC, SortOrder
        `;
    },

    DELETE_HERO_SLOTS: () => {
        return `
            DELETE FROM dbo.HomeHeroSlots
        `;
    },

    INSERT_HERO_SLOT: () => {
        return `
            INSERT INTO dbo.HomeHeroSlots (
                SlotNumber,
                ProductId,
                ImageKey,
                UpdatedBy
            ) VALUES (
                @SlotNumber,
                @ProductId,
                @ImageKey,
                @AdminId
            )
        `;
    },

    /* ---------------- shelves (database/08_home_shelves.sql) ---------------- */

    GET_SHELVES: () => {
        return `
            SELECT
                s.ShelfId,
                s.SortOrder,
                s.Kicker,
                s.Title,
                s.Source,
                s.CategoryId,
                c.Name AS CategoryName,
                c.IsActive AS CategoryActive,
                s.MaxPrice,
                s.SortBy,
                s.ItemCount,
                s.ShowOutOfStock,
                s.IsActive,
                s.UpdatedOn
            FROM dbo.HomeShelves s
            LEFT JOIN dbo.Categories c ON c.CategoryId = s.CategoryId
            ORDER BY s.SortOrder, s.Title
        `;
    },

    GET_CATEGORY_FOR_SHELF: () => {
        return `
            SELECT
                CategoryId,
                Name
            FROM dbo.Categories
            WHERE CategoryId = @CategoryId
        `;
    },

    // The products a shelf would show, as on the website: visible products only, in-stock first.
    // MatchCount is how many products match in total (before TOP).
    // `orderBy` is one of the fixed sort expressions in homePageService; `withSales` adds last-30-days sales (bestsellers).
    GET_SHELF_PRODUCTS: (orderBy, withSales) => {
        return `
            SELECT TOP (@Top)
                p.ProductId,
                p.Title,
                p.Author,
                p.SellingPrice,
                p.StockQty,
                (SELECT TOP 1 StorageKey FROM dbo.ProductImages i WHERE i.ProductId = p.ProductId ORDER BY i.IsPrimary DESC, i.SortOrder) AS ImageKey,
                COUNT(*) OVER () AS MatchCount
            FROM dbo.Products p
            JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
            LEFT JOIN dbo.Categories pc ON pc.CategoryId = c.ParentCategoryId
            ${withSales ? `CROSS APPLY (
                SELECT SUM(oi.Qty) AS Sold
                FROM dbo.OrderItems oi
                JOIN dbo.Orders o ON o.OrderId = oi.OrderId
                WHERE oi.ProductId = p.ProductId
                  AND o.Status <> 'CANCELLED'
                  AND o.PlacedOn >= DATEADD(DAY, -30, SYSUTCDATETIME())
            ) s` : ''}
            WHERE p.IsActive = 1 AND c.IsActive = 1 AND (pc.CategoryId IS NULL OR pc.IsActive = 1)
              AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId OR c.ParentCategoryId = @CategoryId)
              AND (@FeaturedOnly = 0 OR p.IsFeatured = 1)
              AND (@OfferOnly = 0 OR p.Mrp > p.SellingPrice)
              AND (@MaxPrice IS NULL OR p.SellingPrice <= @MaxPrice)
              AND (@InStockOnly = 0 OR p.StockQty > 0)
              ${withSales ? 'AND s.Sold > 0' : ''}
            ORDER BY
                CASE WHEN p.StockQty > 0 THEN 0 ELSE 1 END,
                ${orderBy}
        `;
    },

    DELETE_SHELVES: () => {
        return `
            DELETE FROM dbo.HomeShelves
        `;
    },

    INSERT_SHELF: () => {
        return `
            INSERT INTO dbo.HomeShelves (
                ShelfId,
                SortOrder,
                Kicker,
                Title,
                Source,
                CategoryId,
                MaxPrice,
                SortBy,
                ItemCount,
                ShowOutOfStock,
                IsActive,
                UpdatedBy
            ) VALUES (
                ISNULL(CAST(@ShelfId AS UNIQUEIDENTIFIER), NEWID()), -- a new shelf sends no id
                @SortOrder,
                @Kicker,
                @Title,
                @Source,
                @CategoryId,
                @MaxPrice,
                @SortBy,
                @ItemCount,
                @ShowOutOfStock,
                @IsActive,
                @AdminId
            )
        `;
    },
};
