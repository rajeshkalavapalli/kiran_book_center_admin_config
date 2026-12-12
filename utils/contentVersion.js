// Tells open website pages that something customers can see has changed (database/07_content_version.sql).
// Call bumpContent('catalogue' | 'home' | 'settings', ...) AFTER the change is saved. It never fails the owner's save:
// if the table is missing (script 07 not run yet) or the update fails, it only logs a line.
const { customQuery } = require('./dbFunctions');

const AREAS = ['catalogue', 'home', 'settings'];

const BUMP_SQL = `
    UPDATE dbo.ContentVersions
    SET Version = Version + 1,
        UpdatedOn = SYSUTCDATETIME()
    WHERE CHARINDEX(',' + Area + ',', @Areas) > 0`;

const bumpContent = async (...areas) => {
    const list = [...new Set(areas.filter((a) => AREAS.includes(a)))];
    if (!list.length) return;
    try {
        await customQuery(BUMP_SQL, { Areas: `,${list.join(',')},` });
    } catch (error) {
        console.error(`Content version not updated (${list.join(', ')}):`, error.message);
    }
};

module.exports = { bumpContent };
