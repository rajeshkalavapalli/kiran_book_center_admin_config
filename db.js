require('dotenv').config({ quiet: true });

const sql = require('mssql');

const dbConfig = {
    server: process.env.DB_SERVER,
    database: process.env.DB_DATABASE,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT) || 1433,
    connectionTimeout: 30000,
    requestTimeout: 60000,
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    options: {
        // Azure SQL needs an encrypted connection (DB_ENCRYPT=true); a local SQL Server doesn't.
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_ENCRYPT !== 'true',
    },
};

const RETRY_MS = 5000;
// A sleeping Azure SQL database (serverless, auto-pause) refuses the first connections for up to a minute while it
// wakes up. Those errors are waited out here instead of failing the customer's request.
const WAKE_MS = 70000;
const TRANSIENT = /\b(40613|40197|40501|49918|49919|49920|4060|4221)\b|not currently available|ETIMEOUT|ESOCKET|ECONNRESET|ECONNCLOSED|ECONNREFUSED/i;
const isTransient = (error) => TRANSIENT.test([error?.code, error?.number, error?.originalError?.number, error?.originalError?.info?.number, error?.message, error?.originalError?.message].filter(Boolean).join(' '));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One shared pool. If connecting fails, the next request starts a fresh attempt
// instead of every request failing until the server is restarted.
let current = null;

const connect = () => {
    if (!current) {
        const pool = new sql.ConnectionPool(dbConfig);
        pool.on('error', (error) => console.error('Database pool error:', error.message));
        current = (async () => {
            const started = Date.now();
            for (let attempt = 1; ; attempt += 1) {
                try {
                    return await pool.connect();
                } catch (error) {
                    if (!isTransient(error) || Date.now() - started > WAKE_MS) throw error;
                    if (attempt === 1) console.log(`Database is waking up (${error.message}). Waiting...`);
                    await pause(Math.min(2000 * attempt, 8000));
                }
            }
        })().catch((error) => {
            current = null;
            throw error;
        });
    }
    return current;
};

const warmUp = () =>
    connect()
        .then(() => console.log('Connected to the database.'))
        .catch((error) => {
            console.error(`Database not reachable yet (${error.message}). Trying again in ${RETRY_MS / 1000} s.`);
            setTimeout(warmUp, RETRY_MS);
        });

module.exports = {
    sql,
    warmUp,
    isTransient,
    pause,
    WAKE_MS,
    get poolPromise() {
        return connect();
    },
};
