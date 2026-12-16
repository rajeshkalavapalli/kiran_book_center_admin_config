// SQL for categories, products, product photos and stock history.
// Query text only: each entry returns the SQL string, and catalogueDA.js runs it (sql.NAME()).

// Shared column list for product queries.
const PRODUCT_COLUMNS = `
                p.ProductId,
                p.Sku,
                p.ProductType,
                p.CategoryId,
                p.Title,
                p.Slug,
                p.Author,
                p.Publisher,
                p.Isbn,
                p.Edition,
                p.PublishYear,
                p.Language,
                p.ClassLevel,
                p.Board,
                p.Subject,
                p.Description,
                p.Mrp,
                p.PricingMode,
                p.DiscountPercent,
                p.NetPrice,
                p.SellingPrice,
                p.GstPercent,
                p.HsnCode,
                p.StockQty,
                p.LowStockAt,
                p.WeightGrams,
                p.FreeShipping,
                p.IsFeatured,
                p.IsActive,
                p.CreatedOn,
                p.UpdatedOn`;

// Siblings: categories with the same parent (both top-level when @ParentCategoryId is NULL).
const SAME_PARENT = `(ParentCategoryId IS NULL AND @ParentCategoryId IS NULL) OR ParentCategoryId = @ParentCategoryId`;

module.exports = {
    /* ---------------- categories ---------------- */

    GET_CATEGORIES: () => {
        return `
            SELECT
                CategoryId,
                ParentCategoryId,
                Name,
                Slug,
                Description,
                SortOrder,
                IsActive,
                (SELECT TOP 1 h.Title FROM dbo.HomeShelves h WHERE h.CategoryId = dbo.Categories.CategoryId ORDER BY h.SortOrder) AS ShelfTitle
            FROM dbo.Categories
            ORDER BY SortOrder, Name
        `;
    },

    // What still uses a category, checked before it can be deleted (locks the row for the transaction).
    GET_CATEGORY_USAGE: () => {
        return `
            SELECT
                c.CategoryId,
                c.Name,
                (SELECT COUNT(*) FROM dbo.Products p WHERE p.CategoryId = c.CategoryId) AS Products
            FROM dbo.Categories c WITH (UPDLOCK, ROWLOCK)
            WHERE c.CategoryId = @Id
        `;
    },

    // Moves every product of a category to another one; @Hide = 1 also takes them off the website.
    MOVE_CATEGORY_PRODUCTS: () => {
        return `
            UPDATE dbo.Products
            SET CategoryId = @ToId,
                IsActive = CASE WHEN @Hide = 1 THEN 0 ELSE IsActive END,
                UpdatedOn = SYSUTCDATETIME()
            WHERE CategoryId = @Id
        `;
    },

    DELETE_CATEGORY: () => {
        return `
            DELETE FROM dbo.Categories
            WHERE CategoryId = @Id
        `;
    },

    GET_CATEGORY_BY_ID: () => {
        return `
            SELECT
                CategoryId,
                ParentCategoryId,
                Name,
                Slug,
                Description,
                SortOrder,
                IsActive
            FROM dbo.Categories
            WHERE CategoryId = @Id
        `;
    },

    CHECK_CATEGORY_SLUG_TAKEN: () => {
        return `
            SELECT 1 AS Taken
            FROM dbo.Categories
            WHERE Slug = @Slug
              AND (@Id IS NULL OR CategoryId <> @Id)
        `;
    },

    CHECK_CATEGORY_HAS_CHILDREN: () => {
        return `
            SELECT TOP 1 1 AS Yes
            FROM dbo.Categories
            WHERE ParentCategoryId = @Id
        `;
    },

    // New categories go to the end of their level (sort order = highest + 10).
    INSERT_CATEGORY: () => {
        return `
            INSERT INTO dbo.Categories (
                ParentCategoryId,
                Name,
                Slug,
                Description,
                SortOrder
            )
            OUTPUT inserted.CategoryId
            VALUES (
                @ParentCategoryId,
                @Name,
                @Slug,
                @Description,
                (SELECT ISNULL(MAX(SortOrder), 0) + 10 FROM dbo.Categories WHERE ${SAME_PARENT})
            )
        `;
    },

    UPDATE_CATEGORY: () => {
        return `
            UPDATE dbo.Categories
            SET ParentCategoryId = @ParentCategoryId,
                Name = @Name,
                Slug = @Slug,
                Description = @Description,
                IsActive = @IsActive
            WHERE CategoryId = @Id
        `;
    },

    GET_SIBLING_CATEGORIES: () => {
        return `
            SELECT
                CategoryId,
                SortOrder
            FROM dbo.Categories
            WHERE ${SAME_PARENT}
            ORDER BY SortOrder, Name
        `;
    },

    UPDATE_CATEGORY_SORT_ORDER: () => {
        return `
            UPDATE dbo.Categories
            SET SortOrder = @SortOrder
            WHERE CategoryId = @Id
        `;
    },

    GET_PRODUCT_COUNTS: () => {
        return `
            SELECT
                CategoryId,
                COUNT(*) AS Products
            FROM dbo.Products
            WHERE CategoryId IS NOT NULL
            GROUP BY CategoryId
        `;
    },

    /* ---------------- products ---------------- */

    // Up to 500 products, recently changed first. Filters are optional: NULL means "any".
    GET_PRODUCTS: () => {
        return `
            SELECT ${PRODUCT_COLUMNS},
                c.Name AS CategoryName,
                (SELECT TOP 1 StorageKey FROM dbo.ProductImages i WHERE i.ProductId = p.ProductId ORDER BY i.IsPrimary DESC, i.SortOrder) AS ImageKey
            FROM dbo.Products p
            JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
            WHERE (@Q IS NULL OR p.Title LIKE @Q OR p.Author LIKE @Q OR p.Publisher LIKE @Q OR p.Isbn LIKE @Q OR p.Sku LIKE @Q)
              AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId OR c.ParentCategoryId = @CategoryId)
              AND (@Type IS NULL OR p.ProductType = @Type)
              AND (@Stock IS NULL OR (@Stock = 'low' AND p.StockQty > 0 AND p.StockQty <= p.LowStockAt) OR (@Stock = 'out' AND p.StockQty = 0))
              AND (@Status IS NULL OR (@Status = 'active' AND p.IsActive = 1) OR (@Status = 'hidden' AND p.IsActive = 0))
            ORDER BY p.UpdatedOn DESC
            OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY
        `;
    },

    GET_PRODUCT_BY_ID: () => {
        return `
            SELECT ${PRODUCT_COLUMNS}
            FROM dbo.Products p
            WHERE p.ProductId = @Id
              AND p.CategoryId IS NOT NULL
        `;
    },

    // Orders and customer requests that point to a product: with none it is really deleted, otherwise its row stays for them.
    // CanKeep = database script 11 has been run. Locks the row; a product already deleted (no category) is not found.
    GET_PRODUCT_USAGE: () => {
        return `
            SELECT
                p.Title,
                (SELECT COUNT(DISTINCT oi.OrderId) FROM dbo.OrderItems oi WHERE oi.ProductId = p.ProductId) AS Orders,
                (SELECT COUNT(DISTINCT ri.RequestId) FROM dbo.ProductRequestItems ri WHERE ri.LinkedProductId = p.ProductId) AS Requests,
                CASE WHEN COL_LENGTH('dbo.Products', 'DeletedOn') IS NULL THEN 0 ELSE 1 END AS CanKeep
            FROM dbo.Products p WITH (UPDLOCK, HOLDLOCK)
            WHERE p.ProductId = @Id
              AND p.CategoryId IS NOT NULL
        `;
    },

    GET_CATEGORY_PRODUCT_IDS: () => {
        return `
            SELECT
                ProductId
            FROM dbo.Products
            WHERE CategoryId = @Id
        `;
    },

    // Deletes a product that old orders or requests still need: it leaves the shop, its category, carts, wishlists and the
    // home page, and its web link is freed. Photos and stock history stay with the old orders.
    ARCHIVE_PRODUCT: () => {
        return `
            DELETE FROM dbo.CartItems
            WHERE ProductId = @Id;
            DELETE FROM dbo.WishlistItems
            WHERE ProductId = @Id;
            DELETE FROM dbo.HomeHeroSlots
            WHERE ProductId = @Id;
            UPDATE dbo.Products
            SET DeletedOn = SYSUTCDATETIME(),
                CategoryId = NULL,
                IsActive = 0,
                IsFeatured = 0,
                Slug = 'deleted-' + LOWER(CONVERT(VARCHAR(36), ProductId)),
                UpdatedOn = SYSUTCDATETIME()
            WHERE ProductId = @Id
        `;
    },

    // Photos, carts, wishlists and home page slots go with the product (ON DELETE CASCADE); its stock history goes here.
    DELETE_PRODUCT: () => {
        return `
            DELETE FROM dbo.StockLedger
            WHERE ProductId = @Id;
            DELETE FROM dbo.Products
            WHERE ProductId = @Id
        `;
    },

    GET_PRODUCT_IMAGES: () => {
        return `
            SELECT
                ProductImageId,
                StorageKey
            FROM dbo.ProductImages
            WHERE ProductId = @Id
            ORDER BY IsPrimary DESC, SortOrder
        `;
    },

    // Web links already used that start like this one ("mental-health", "mental-health-vgs"...).
    GET_SIMILAR_SLUGS: () => {
        return `
            SELECT
                Slug
            FROM dbo.Products
            WHERE Slug = @Base
               OR Slug LIKE @Base + '-%'
        `;
    },

    // Whether the same product is already in the list (everything that tells two editions apart is equal), or its ISBN or SKU is used.
    CHECK_PRODUCT_TAKEN: () => {
        return `
            SELECT
                (SELECT COUNT(*)
                 FROM dbo.Products
                 WHERE Title = @Title
                   AND ProductType = @ProductType
                   AND ISNULL(Author, '') = ISNULL(@Author, '')
                   AND ISNULL(Publisher, '') = ISNULL(@Publisher, '')
                   AND ISNULL(Edition, '') = ISNULL(@Edition, '')
                   AND ISNULL(PublishYear, 0) = ISNULL(@PublishYear, 0)
                   AND ISNULL(ClassLevel, '') = ISNULL(@ClassLevel, '')
                   AND ISNULL(Board, '') = ISNULL(@Board, '')
                   AND ISNULL(Language, '') = ISNULL(@Language, '')
                   AND CategoryId IS NOT NULL
                   AND (@Id IS NULL OR ProductId <> @Id)) AS SameProduct,
                (SELECT COUNT(*) FROM dbo.Products WHERE @Isbn IS NOT NULL AND Isbn = @Isbn AND CategoryId IS NOT NULL AND (@Id IS NULL OR ProductId <> @Id)) AS IsbnTaken,
                (SELECT COUNT(*) FROM dbo.Products WHERE @Sku IS NOT NULL AND Sku = @Sku AND CategoryId IS NOT NULL AND (@Id IS NULL OR ProductId <> @Id)) AS SkuTaken
        `;
    },

    CHECK_PRODUCT_EXISTS: () => {
        return `
            SELECT
                ProductId
            FROM dbo.Products
            WHERE ProductId = @Id
              AND CategoryId IS NOT NULL
        `;
    },

    // New products start with 0 stock; opening stock is added through the stock ledger.
    INSERT_PRODUCT: () => {
        return `
            INSERT INTO dbo.Products (
                ProductId,
                Sku,
                ProductType,
                CategoryId,
                Title,
                Slug,
                Author,
                Publisher,
                Isbn,
                Edition,
                PublishYear,
                Language,
                ClassLevel,
                Board,
                Subject,
                Description,
                Mrp,
                PricingMode,
                DiscountPercent,
                NetPrice,
                GstPercent,
                HsnCode,
                StockQty,
                LowStockAt,
                WeightGrams,
                FreeShipping,
                IsFeatured,
                IsActive
            ) VALUES (
                @NewId,
                @Sku,
                @ProductType,
                @CategoryId,
                @Title,
                @Slug,
                @Author,
                @Publisher,
                @Isbn,
                @Edition,
                @PublishYear,
                @Language,
                @ClassLevel,
                @Board,
                @Subject,
                @Description,
                @Mrp,
                @PricingMode,
                @DiscountPercent,
                @NetPrice,
                @GstPercent,
                @HsnCode,
                0,
                @LowStockAt,
                @WeightGrams,
                @FreeShipping,
                @IsFeatured,
                @IsActive
            )
        `;
    },

    UPDATE_PRODUCT: () => {
        return `
            UPDATE dbo.Products
            SET Sku = @Sku,
                ProductType = @ProductType,
                CategoryId = @CategoryId,
                Title = @Title,
                Slug = @Slug,
                Author = @Author,
                Publisher = @Publisher,
                Isbn = @Isbn,
                Edition = @Edition,
                PublishYear = @PublishYear,
                Language = @Language,
                ClassLevel = @ClassLevel,
                Board = @Board,
                Subject = @Subject,
                Description = @Description,
                Mrp = @Mrp,
                PricingMode = @PricingMode,
                DiscountPercent = @DiscountPercent,
                NetPrice = @NetPrice,
                GstPercent = @GstPercent,
                HsnCode = @HsnCode,
                LowStockAt = @LowStockAt,
                WeightGrams = @WeightGrams,
                FreeShipping = @FreeShipping,
                IsFeatured = @IsFeatured,
                IsActive = @IsActive,
                UpdatedOn = SYSUTCDATETIME()
            WHERE ProductId = @Id
        `;
    },

    UPDATE_PRODUCT_ACTIVE: () => {
        return `
            UPDATE dbo.Products
            SET IsActive = @Active,
                UpdatedOn = SYSUTCDATETIME()
            WHERE ProductId = @Id
              AND CategoryId IS NOT NULL
        `;
    },

    DELETE_PRODUCT_IMAGES: () => {
        return `
            DELETE FROM dbo.ProductImages
            WHERE ProductId = @Id
        `;
    },

    INSERT_PRODUCT_IMAGE: () => {
        return `
            INSERT INTO dbo.ProductImages (
                ProductId,
                StorageKey,
                SortOrder,
                IsPrimary
            ) VALUES (
                @ProductId,
                @StorageKey,
                @SortOrder,
                @IsPrimary
            )
        `;
    },

    // When a product is created from a customer's book request, remember which request line it came from.
    LINK_REQUEST_ITEM_TO_PRODUCT: () => {
        return `
            UPDATE dbo.ProductRequestItems
            SET LinkedProductId = @ProductId
            WHERE RequestId = @RequestId
              AND LineNumber = @LineNumber
        `;
    },

    /* ---------------- stock ---------------- */

    GET_STOCK_LEDGER: () => {
        return `
            SELECT TOP 200
                EntryId,
                ProductId,
                Change,
                QtyAfter,
                Reason,
                RefId,
                Note,
                CreatedOn
            FROM dbo.StockLedger
            WHERE ProductId = @Id
            ORDER BY EntryId DESC
        `;
    },
};
