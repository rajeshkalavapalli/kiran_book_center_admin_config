// Data access for the home page (hero and shelves): runs the queries in sql.js and returns plain rows.
// Functions that take `tx` run inside the caller's transaction.
const { customQuery, multiQuery, inTransaction } = require('../../utils/dbFunctions');
const sql = require('./sql');

const run = (tx) => (tx ? tx.run : customQuery);

exports.withTransaction = inTransaction;

exports.getHeroSlots = async () => {
    const [slots, images] = await multiQuery(sql.GET_HERO_SLOTS());
    return { slots, images };
};

exports.getProductForHero = async (productId) => {
    const [row] = await customQuery(sql.GET_PRODUCT_FOR_HERO(), { ProductId: productId });
    return row || null;
};

exports.getProductImageKeys = async (productId) => {
    const rows = await customQuery(sql.GET_PRODUCT_IMAGE_KEYS(), { ProductId: productId });
    return rows.map((r) => r.StorageKey);
};

exports.deleteHeroSlots = async (tx) => {
    return await run(tx)(sql.DELETE_HERO_SLOTS());
};

exports.insertHeroSlot = async (tx, { slotNumber, productId, imageKey, adminId }) => {
    return await run(tx)(sql.INSERT_HERO_SLOT(), { SlotNumber: slotNumber, ProductId: productId, ImageKey: imageKey, AdminId: adminId });
};

/* ---------------- shelves ---------------- */

exports.getShelves = async () => {
    return await customQuery(sql.GET_SHELVES());
};

exports.getCategoryForShelf = async (categoryId) => {
    const [row] = await customQuery(sql.GET_CATEGORY_FOR_SHELF(), { CategoryId: categoryId });
    return row || null;
};

exports.getShelfProducts = async ({ orderBy, withSales, top, categoryId, featuredOnly, offerOnly, maxPrice, inStockOnly }) => {
    return await customQuery(sql.GET_SHELF_PRODUCTS(orderBy, withSales), {
        Top: top,
        CategoryId: categoryId,
        FeaturedOnly: featuredOnly ? 1 : 0,
        OfferOnly: offerOnly ? 1 : 0,
        MaxPrice: maxPrice,
        InStockOnly: inStockOnly ? 1 : 0,
    });
};

exports.deleteShelves = async (tx) => {
    return await run(tx)(sql.DELETE_SHELVES());
};

exports.insertShelf = async (tx, shelf) => {
    return await run(tx)(sql.INSERT_SHELF(), {
        ShelfId: shelf.shelfId,
        SortOrder: shelf.sortOrder,
        Kicker: shelf.kicker,
        Title: shelf.title,
        Source: shelf.source,
        CategoryId: shelf.categoryId,
        MaxPrice: shelf.maxPrice,
        SortBy: shelf.sortBy,
        ItemCount: shelf.itemCount,
        ShowOutOfStock: shelf.showOutOfStock ? 1 : 0,
        IsActive: shelf.isActive ? 1 : 0,
        AdminId: shelf.adminId,
    });
};
