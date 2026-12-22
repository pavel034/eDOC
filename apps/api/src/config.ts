/**
 * Runtime configuration, read once from environment variables.
 * Everything that differs between banks or environments (Test/UAT, Production, DR)
 * comes from here or from the `setting` table, never from code.
 */
function str(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback === undefined) throw new Error(`Missing environment variable ${name}`);
    return fallback;
  }
  return v;
}

function int(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? parseInt(v, 10) : fallback;
}

export const config = {
  env: str('NODE_ENV', 'development'),
  port: int('PORT', 3000),
  databaseUrl: str('DATABASE_URL', 'postgres://postgres@localhost:5432/edoc'),
  jwtSecret: str('JWT_SECRET', 'dev-only-change-me'),
  /** Which file under seeds/banks/ to load with `npm run seed`. */
  bankSeed: str('BANK_SEED', 'sbac'),
  seedDir: str('SEED_DIR', ''),
  /** Public address of the web app, used in password reset links. */
  appUrl: str('APP_URL', 'http://localhost:5173'),
  /** Core banking adapter: "mock" until the bank's own adapter exists. */
  cbsAdapter: str('CBS_ADAPTER', 'mock'),
  /** Settings for CBS_ADAPTER=http, the generic REST adapter. See docs/cbs-integration.md. */
  cbs: {
    baseUrl: str('CBS_BASE_URL', ''),
    customerPath: str('CBS_CUSTOMER_PATH', '/customers/{cbsId}'),
    auth: str('CBS_AUTH', 'none') as 'none' | 'bearer' | 'basic' | 'header',
    token: str('CBS_TOKEN', ''),
    username: str('CBS_USERNAME', ''),
    password: str('CBS_PASSWORD', ''),
    authHeader: str('CBS_AUTH_HEADER', 'x-api-key'),
    timeoutMs: int('CBS_TIMEOUT_MS', 8000),
    rejectUnauthorized: str('CBS_TLS_REJECT_UNAUTHORIZED', 'true') === 'true',
    caFile: str('CBS_CA_FILE', ''),
    mappingFile: str('CBS_MAPPING_FILE', ''),
  },
  /** Where uploaded documents are stored. Mount a volume or network share here in production. */
  uploadDir: str('UPLOAD_DIR', './data/uploads'),
  /** The bank's time zone: decides what "today" is for expiry lists and when reminders run. */
  timeZone: str('BANK_TIME_ZONE', 'Asia/Dhaka'),
  admin: {
    username: str('ADMIN_USERNAME', 'admin'),
    password: str('ADMIN_PASSWORD', 'ChangeMe#123'),
    email: str('ADMIN_EMAIL', 'admin@example.com'),
  },
  ldap: {
    /** e.g. ldaps://dc1.bank.local:636. Leave empty to turn AD sign-in off. */
    url: str('LDAP_URL', ''),
    /** DN or UPN template for binding; {username} is replaced, e.g. {username}@bank.local */
    userTemplate: str('LDAP_USER_TEMPLATE', '{username}'),
    timeoutMs: int('LDAP_TIMEOUT_MS', 5000),
    tlsRejectUnauthorized: str('LDAP_TLS_REJECT_UNAUTHORIZED', 'true') === 'true',
  },
  smtp: {
    /** Leave empty to log emails instead of sending them (development). */
    host: str('SMTP_HOST', ''),
    port: int('SMTP_PORT', 25),
    secure: str('SMTP_SECURE', 'false') === 'true',
    user: str('SMTP_USER', ''),
    password: str('SMTP_PASSWORD', ''),
    from: str('SMTP_FROM', 'edoc@localhost'),
  },
};

if (config.env === 'production' && config.jwtSecret === 'dev-only-change-me') {
  throw new Error('JWT_SECRET must be set in production');
}
