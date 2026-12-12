// Routes for the website's home page settings. Routes only: the work is in homePageHandler.js.
const express = require('express');

const homePageHandler = require('./homePageHandler');

const router = express.Router();

router.get('/home-hero', homePageHandler.getHomeHero);
router.put('/home-hero', homePageHandler.saveHomeHero);
router.get('/home-shelves', homePageHandler.getHomeShelves);
router.post('/home-shelves/preview', homePageHandler.previewHomeShelf);
router.put('/home-shelves', homePageHandler.saveHomeShelves);

module.exports = router;
