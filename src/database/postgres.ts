/** CJS-safe load — avoids `postgres.default is not a function` under ts-node */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const postgres = require('postgres') as typeof import('postgres');

export default postgres;
