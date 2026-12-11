import { resetMockDb, getSchemaDescription } from '../server/db/mock.js';

resetMockDb();
const schema = getSchemaDescription();
console.log('已重建 mock SQLite，表：', Object.keys(schema).join(', '));
