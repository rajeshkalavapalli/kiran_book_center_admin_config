// Business rules for the home page hero: up to 3 slots, one product per slot (no product twice),
// and the chosen photo must be one of that product's photos.
// No SQL and no req/res here: the database goes through homePageDA.js, the HTTP side is homePageHandler.js.
// Each exported function: try → do the work → return the result; catch → log unexpected errors → throw to the handler.
const { fail, isGuid, text } = require('../../utils/access');
const { audit } = require('../../utils/shop');
const { bumpContent } = require('../../utils/contentVersion');
const homePageDA = require('./homePageDA');

const SLOT_COUNT = 3;

// Until database/06_home_hero.sql has been run, the table doesn't exist: say so plainly instead of "Failed to …".
const needsScript = (err) => (/Invalid object name 'dbo\.HomeHeroSlots'/i.test(String(err?.message)) ? fail(503, 'The home page hero needs the database script 06_home_hero.sql. Run it in SSMS, then try again.') : err);

/* ---------------- helpers ---------------- */

// Checks the slots the admin panel sent and returns clean ones ([{ slotNumber, productId, imageKey }]).
const cleanSlots = async (slots) => {
    const list = (Array.isArray(slots) ? slots : []).filter((s) => s && s.ProductId);
    const used = new Set();
    const clean = [];
    for (const s of list) {
        const slotNumber = Number(s.SlotNumber);
        if (!Number.isInteger(slotNumber) || slotNumber < 1 || slotNumber > SLOT_COUNT) throw fail(400, `Slots are numbered 1 to ${SLOT_COUNT}.`);
        if (clean.some((c) => c.slotNumber === slotNumber)) throw fail(400, `Slot ${slotNumber} is used twice.`);
        if (!isGuid(s.ProductId)) throw fail(400, `Slot ${slotNumber}: choose a product.`);
        const productId = String(s.ProductId).toLowerCase();
        if (used.has(productId)) throw fail(400, 'The same product is chosen twice. Pick a different product for each slot.');
        used.add(productId);

        const product = await homePageDA.getProductForHero(productId);
        if (!product) throw fail(400, `Slot ${slotNumber}: that product was not found.`);
        if (!product.IsActive) throw fail(400, `Slot ${slotNumber}: "${product.Title}" is hidden from the website. Show it first, or pick another product.`);

        let imageKey = s.ImageKey ? String(s.ImageKey) : null;
        if (imageKey) {
            const keys = await homePageDA.getProductImageKeys(productId);
            if (!keys.includes(imageKey)) throw fail(400, `Slot ${slotNumber}: that photo doesn't belong to "${product.Title}". Pick one of its photos.`);
        }
        clean.push({ slotNumber, productId, imageKey });
    }
    return clean;
};

/* ---------------- service functions (called by homePageHandler.js) ---------------- */

// The 3 hero slots, each with its product and all of that product's photos (empty slots are null).
exports.getHomeHero = async () => {
    try {
        const { slots, images } = await homePageDA.getHeroSlots();
        const result = Array.from({ length: SLOT_COUNT }, (_, i) => {
            const s = slots.find((x) => x.SlotNumber === i + 1);
            if (!s) return { SlotNumber: i + 1, Product: null, ImageKey: null };
            const photos = images.filter((im) => im.ProductId.toLowerCase() === s.ProductId.toLowerCase()).map((im) => im.StorageKey);
            return {
                SlotNumber: s.SlotNumber,
                // If the chosen photo was removed from the product since, fall back to its main photo.
                ImageKey: s.ImageKey && photos.includes(s.ImageKey) ? s.ImageKey : null,
                UpdatedOn: s.UpdatedOn,
                Product: { ProductId: s.ProductId, Title: s.Title, Slug: s.Slug, Author: s.Author, ProductType: s.ProductType, StockQty: s.StockQty, IsActive: s.IsActive, Images: photos },
            };
        });
        return result;
    } catch (err) {
        const e = needsScript(err);
        if (!e.status) console.log('error in homePageService.getHomeHero', e);
        throw e;
    }
};

// Replaces the hero with the slots given. slots: [{ SlotNumber, ProductId, ImageKey }]; a missing slot = empty.
exports.saveHomeHero = async (adminId, slots) => {
    try {
        const clean = await cleanSlots(slots);
        await homePageDA.withTransaction(async (tx) => {
            await homePageDA.deleteHeroSlots(tx);
            for (const s of clean) await homePageDA.insertHeroSlot(tx, { ...s, adminId });
        });
        await audit({ actorId: adminId, action: 'HOME_HERO_UPDATED', details: clean.map((s) => ({ slot: s.slotNumber, productId: s.productId })) });
        await bumpContent('home');
        const result = await exports.getHomeHero();
        return result;
    } catch (err) {
        const e = needsScript(err);
        if (!e.status) console.log('error in homePageService.saveHomeHero', e);
        throw e;
    }
};

/* =====================================================================
   Shelves: the rows of products on the website's home page.
   Up to 8, in the owner's order. Each is filled automatically from one source.
   ===================================================================== */

const MAX_SHELVES = 8;
const SOURCES = ['CATEGORY', 'BESTSELLERS', 'NEW', 'OFFER', 'FEATURED', 'PRICE'];
// Fixed ORDER BY expressions; the admin panel only picks a key, so no user text reaches the SQL.
const SHELF_SORTS = {
    featured: 'p.IsFeatured DESC, p.CreatedOn DESC',
    newest: 'p.CreatedOn DESC',
    priceLow: 'p.SellingPrice ASC, p.Title',
    discount: '(p.Mrp - p.SellingPrice) / NULLIF(p.Mrp, 0) DESC, p.Title',
    bestsellers: 's.Sold DESC, p.Title',
};
const PREVIEW_COVERS = 6;

const shelvesNeedScript = (err) => (/Invalid object name 'dbo\.HomeShelves'/i.test(String(err?.message)) ? fail(503, 'Home page shelves need the database script 08_home_shelves.sql. Run it in SSMS, then try again.') : err);

// How a shelf picks its products: which filter and which order. Only CATEGORY and PRICE shelves let the owner choose the order.
const shelfQuery = (shelf, top) => {
    const sortKey = shelf.source === 'BESTSELLERS' ? 'bestsellers'
        : shelf.source === 'NEW' ? 'newest'
        : shelf.source === 'OFFER' ? 'discount'
        : shelf.source === 'FEATURED' ? 'newest'
        : shelf.sortBy || 'featured';
    return {
        orderBy: SHELF_SORTS[sortKey],
        withSales: shelf.source === 'BESTSELLERS',
        top,
        categoryId: shelf.source === 'CATEGORY' ? shelf.categoryId : null,
        featuredOnly: shelf.source === 'FEATURED',
        offerOnly: shelf.source === 'OFFER',
        maxPrice: shelf.source === 'PRICE' ? shelf.maxPrice : null,
        inStockOnly: !shelf.showOutOfStock,
    };
};

// { count, products } a shelf would show right now. A category shelf without a category matches nothing.
const matchShelf = async (shelf, top) => {
    if (shelf.source === 'CATEGORY' && !shelf.categoryId) return { count: 0, products: [] };
    const rows = await homePageDA.getShelfProducts(shelfQuery(shelf, top));
    return { count: rows.length ? rows[0].MatchCount : 0, products: rows.map(({ MatchCount, ...p }) => p) };
};

// A database row in the shape the service works with.
const fromRow = (r) => ({
    shelfId: r.ShelfId,
    source: r.Source,
    categoryId: r.CategoryId,
    maxPrice: r.MaxPrice === null ? null : Number(r.MaxPrice),
    sortBy: r.SortBy,
    itemCount: r.ItemCount,
    showOutOfStock: !!r.ShowOutOfStock,
});

// Checks one shelf from the admin panel and returns a clean one. `n` is its position, for messages.
const cleanShelf = async (s, n) => {
    const label = `Shelf ${n}`;
    const title = text(s?.Title, 60);
    if (!title) throw fail(400, `${label}: give it a title.`);
    const source = String(s?.Source || '').toUpperCase();
    if (!SOURCES.includes(source)) throw fail(400, `${label} ("${title}"): choose what fills it.`);

    let categoryId = null;
    if (source === 'CATEGORY') {
        if (!isGuid(s.CategoryId)) throw fail(400, `${label} ("${title}"): choose a category.`);
        categoryId = String(s.CategoryId).toLowerCase();
        if (!(await homePageDA.getCategoryForShelf(categoryId))) throw fail(400, `${label} ("${title}"): that category was not found.`);
    }

    let maxPrice = null;
    if (source === 'PRICE') {
        maxPrice = Math.round(Number(s.MaxPrice) * 100) / 100;
        if (!Number.isFinite(maxPrice) || maxPrice <= 0 || maxPrice > 100000) throw fail(400, `${label} ("${title}"): enter a price limit between ₹1 and ₹1,00,000.`);
    }

    const sortBy = source === 'CATEGORY' || source === 'PRICE' ? (['featured', 'newest', 'priceLow', 'discount'].includes(s.SortBy) ? s.SortBy : 'featured') : null;
    const itemCount = Number(s.ItemCount ?? 10);
    if (!Number.isInteger(itemCount) || itemCount < 4 || itemCount > 20) throw fail(400, `${label} ("${title}"): show between 4 and 20 products.`);

    return {
        shelfId: isGuid(s.ShelfId) ? String(s.ShelfId).toLowerCase() : null,
        kicker: text(s.Kicker, 40),
        title,
        source,
        categoryId,
        maxPrice,
        sortBy,
        itemCount,
        showOutOfStock: !!s.ShowOutOfStock,
        isActive: s.IsActive === undefined ? true : !!s.IsActive,
    };
};

// Every shelf in order, each with how many products match now and the first few covers.
exports.getHomeShelves = async () => {
    try {
        const rows = await homePageDA.getShelves();
        const shelves = await Promise.all(
            rows.map(async (r) => {
                const shelf = fromRow(r);
                const { count, products } = await matchShelf(shelf, Math.min(PREVIEW_COVERS, shelf.itemCount));
                return {
                    ShelfId: r.ShelfId,
                    Kicker: r.Kicker,
                    Title: r.Title,
                    Source: r.Source,
                    CategoryId: r.CategoryId,
                    CategoryName: r.CategoryName,
                    CategoryActive: r.CategoryActive === null ? null : !!r.CategoryActive,
                    MaxPrice: shelf.maxPrice,
                    SortBy: r.SortBy,
                    ItemCount: r.ItemCount,
                    ShowOutOfStock: !!r.ShowOutOfStock,
                    IsActive: !!r.IsActive,
                    MatchCount: count,
                    Preview: products,
                };
            })
        );
        return { maxShelves: MAX_SHELVES, shelves };
    } catch (err) {
        const e = shelvesNeedScript(err);
        if (!e.status) console.log('error in homePageService.getHomeShelves', e);
        throw e;
    }
};

// What a shelf being edited would show (before saving): the match count and the first covers.
exports.previewHomeShelf = async (shelf) => {
    try {
        const clean = await cleanShelf({ Title: 'Preview', ...shelf }, 1);
        const { count, products } = await matchShelf(clean, Math.min(PREVIEW_COVERS, clean.itemCount));
        return { MatchCount: count, Preview: products };
    } catch (err) {
        if (!err.status) console.log('error in homePageService.previewHomeShelf', err);
        throw err;
    }
};

// Saves the whole list in the order sent (replaces what was there).
exports.saveHomeShelves = async (adminId, shelves) => {
    try {
        const list = Array.isArray(shelves) ? shelves : [];
        if (list.length > MAX_SHELVES) throw fail(400, `The home page can have up to ${MAX_SHELVES} shelves. Delete one first.`);
        const clean = [];
        for (let i = 0; i < list.length; i++) clean.push({ ...(await cleanShelf(list[i], i + 1)), sortOrder: i + 1, adminId });
        const ids = clean.map((s) => s.shelfId).filter(Boolean);
        if (new Set(ids).size !== ids.length) throw fail(400, 'The same shelf was sent twice. Reload the page and try again.');

        await homePageDA.withTransaction(async (tx) => {
            await homePageDA.deleteShelves(tx);
            for (const s of clean) await homePageDA.insertShelf(tx, s);
        });
        await audit({ actorId: adminId, action: 'HOME_SHELVES_UPDATED', details: clean.map((s) => ({ title: s.title, source: s.source, active: s.isActive })) });
        await bumpContent('home');
        const result = await exports.getHomeShelves();
        return result;
    } catch (err) {
        const e = shelvesNeedScript(err);
        if (!e.status) console.log('error in homePageService.saveHomeShelves', e);
        throw e;
    }
};
