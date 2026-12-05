import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Nạp file .env ở gốc monorepo nếu có; biến môi trường sẵn có được ưu tiên. */
const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
