// HTTP side of the website's home page settings (the hero and the shelves).
// Each handler: read what the admin panel sent → call ONE service function → send the result.
// Errors: a service error with `status` (from fail()) is a message for the owner; anything else is logged and becomes a 500.
const homePageService = require('./homePageService');

exports.getHomeHero = async (req, res) => {
    try {
        const result = await homePageService.getHomeHero();
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while loading the home page hero', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to load the home page hero.' });
    }
};

exports.saveHomeHero = async (req, res) => {
    try {
        const adminId = req.admin.adminId;
        const { slots } = req.body || {};
        const result = await homePageService.saveHomeHero(adminId, slots);
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while saving the home page hero', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to save the home page hero.' });
    }
};

exports.getHomeShelves = async (req, res) => {
    try {
        const result = await homePageService.getHomeShelves();
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while loading the home page shelves', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to load the home page shelves.' });
    }
};

exports.previewHomeShelf = async (req, res) => {
    try {
        const shelf = req.body || {};
        const result = await homePageService.previewHomeShelf(shelf);
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while previewing a home page shelf', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to preview the shelf.' });
    }
};

exports.saveHomeShelves = async (req, res) => {
    try {
        const adminId = req.admin.adminId;
        const { shelves } = req.body || {};
        const result = await homePageService.saveHomeShelves(adminId, shelves);
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while saving the home page shelves', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to save the home page shelves.' });
    }
};
