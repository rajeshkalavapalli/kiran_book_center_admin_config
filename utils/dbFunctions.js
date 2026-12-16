// Raw-query helpers (same shape as Pharmalyx).
//   customQuery(sql, inputs)   one statement batch, returns the first recordset
//   inTransaction(work)        work(tx) inside one transaction; tx.run(sql, inputs) returns the recordset.
//                              Anything thrown rolls everything back.
const db = require('../db');

// Retries a query that could not start because the database connection dropped (e.g. Azure woke it from a pause).
// Only reads are retried after a dropped connection: a write is never sent twice.
const READ_ONLY = /^\s*(SELECT|WITH)\b/i;
const WRITES = /\b(INSERT|UPDATE|DELETE|MERGE|EXEC|EXECUTE)\b/i;
const withRetry = async (sqlText, work) => {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await work();
        } catch (error) {
            const notSent = error instanceof db.sql.ConnectionError; // no connection was given, so nothing ran
            const safe = notSent || (READ_ONLY.test(sqlText) && !WRITES.test(sqlText));
            if (!safe || !db.isTransient(error) || Date.now() - started > db.WAKE_MS) throw error;
            await db.pause(Math.min(1000 * attempt, 5000));
        }
    }
};

const addInputs = (request, inputs) => Object.entries(inputs).forEach(([name, value]) => request.input(name, value === undefined ? null : value));

const customQuery = async (sqlQuery, inputs = {}) =>
    withRetry(sqlQuery, async () => {
        const pool = await db.poolPromise;
        const request = pool.request();
        addInputs(request, inputs);
        const result = await request.query(sqlQuery);
        return result.recordset ?? [];
    });

// All recordsets of a multi-SELECT batch.
const multiQuery = async (sqlQuery, inputs = {}) =>
    withRetry(sqlQuery, async () => {
        const pool = await db.poolPromise;
        const request = pool.request();
        addInputs(request, inputs);
        const result = await request.query(sqlQuery);
        return result.recordsets || [];
    });

const inTransaction = async (work) => {
    const pool = await db.poolPromise;
    const transaction = pool.transaction();
    await withRetry('BEGIN TRANSACTION', () => transaction.begin()); // nothing has run yet, so a failed start is retried
    try {
        const tx = {
            run: async (sqlText, inputs = {}) => {
                const request = new db.sql.Request(transaction);
                addInputs(request, inputs);
                const result = await request.query(sqlText);
                return result.recordset || [];
            },
        };
        const result = await work(tx);
        await transaction.commit();
        return result;
    } catch (error) {
        await transaction.rollback().catch(() => null);
        throw error;
    }
};

module.exports = { customQuery, multiQuery, inTransaction };
