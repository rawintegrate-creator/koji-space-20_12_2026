import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { broadcastLiveEvent } from './liveHub';

export type PortalStaffRole = 'owner' | 'manager' | 'admin' | 'warehouse' | 'barista' | 'kasir' | 'runner';
export type PortalApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface StaffAccountRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  passwordHash: string;
  authMethod: 'email' | 'gmail';
  requestedRole: PortalStaffRole;
  role: PortalStaffRole;
  area: string;
  status: PortalApprovalStatus;
  active: boolean;
  firebaseUid?: string;
  rejectionReason?: string;
  approvedBy?: string;
  approvedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SafeStaffAccount {
  id: string;
  name: string;
  phone: string;
  email: string;
  authMethod: 'email' | 'gmail';
  requestedRole: PortalStaffRole;
  role: PortalStaffRole;
  area: string;
  status: PortalApprovalStatus;
  active: boolean;
  firebaseUid?: string;
  rejectionReason?: string;
  approvedBy?: string;
  approvedAt?: number;
  createdAt: number;
  updatedAt: number;
}

interface TokenPayload {
  sub: string;
  email: string;
  role: PortalStaffRole;
  iat: number;
  exp: number;
}

export interface ResolvedStaffCaller {
  email: string;
  role: PortalStaffRole;
  account: SafeStaffAccount;
  authSource: 'bearer' | 'cookie';
}

const STAFF_COOKIE_NAME = 'koji_staff_session';

const OWNER_BOOTSTRAP_EMAILS = new Set(['kojispace@gmail.com','adhibbagusnf009@gmail.com','cultureterate@gmail.com']);

const VALID_REQUEST_ROLES = new Set<PortalStaffRole>([
  'barista',
  'kasir',
  'runner',
  'warehouse',
  'admin',
  'manager',
]);

const VALID_ASSIGNABLE_ROLES = new Set<PortalStaffRole>([
  'barista',
  'kasir',
  'runner',
  'warehouse',
  'admin',
  'manager',
  'owner',
]);

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function getSessionSecret(): string {
  const configuredSecret = (process.env.STAFF_SESSION_SECRET || '').trim();
  if (configuredSecret) {
    if (configuredSecret.length < 32) {
      throw new Error('STAFF_SESSION_SECRET must contain at least 32 characters.');
    }
    return configuredSecret;
  }

  // Local development remains convenient, but production must use a stable,
  // externally managed secret so sessions survive restarts and instances.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('STAFF_SESSION_SECRET is required in production.');
  }
  return EPHEMERAL_SECRET;
}

function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().slice(0, 120);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isBootstrapOwnerEmail(email: string): boolean {
  return OWNER_BOOTSTRAP_EMAILS.has(email.trim().toLowerCase());
}

function sanitizeAccount(acc: StaffAccountRecord): SafeStaffAccount {
  return {
    id: acc.id,
    name: acc.name,
    phone: acc.phone,
    email: acc.email,
    authMethod: acc.authMethod,
    requestedRole: acc.requestedRole,
    role: acc.role,
    area: acc.area,
    status: acc.status,
    active: acc.active,
    firebaseUid: acc.firebaseUid,
    rejectionReason: acc.rejectionReason,
    approvedBy: acc.approvedBy,
    approvedAt: acc.approvedAt,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeCompareText(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.email !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (req.secure) return true;
  return false;
}

function setStaffSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  const https = isHttpsRequest(req);
  const attrs = [
    `${STAFF_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    https ? 'Secure' : '',
    'SameSite=Lax',
    
  ].filter(Boolean);
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearStaffSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const attrs = [
    `${STAFF_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    https ? 'Secure' : '',
    'SameSite=Lax',
    
  ].filter(Boolean);
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function createStaffAuthModule(rootDir: string) {
  const STAFF_FILE = path.resolve(rootDir, 'data', 'staff-accounts.json');
  const REVOKED_FILE = path.resolve(rootDir, 'data', 'staff-revoked-tokens.json');
  async function readRevoked(): Promise<Record<string, number>> {
    try {
      const m = JSON.parse(await fs.readFile(REVOKED_FILE, 'utf8')) as Record<string, number>;
      const n = Date.now();
      return Object.fromEntries(Object.entries(m).filter(([, e]) => Number(e) > n));
    } catch {
      return {};
    }
  }
  async function revokeTok(t: string, exp: number): Promise<void> {
    const h = crypto.createHash('sha256').update(t).digest('hex');
    const m = await readRevoked();
    m[h] = exp;
    await fs.mkdir(path.dirname(REVOKED_FILE), { recursive: true });
    const tmp = `${REVOKED_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(m), 'utf8');
    await fs.rename(tmp, REVOKED_FILE);
  }
  async function isRevoked(t: string): Promise<boolean> {
    const h = crypto.createHash('sha256').update(t).digest('hex');
    return Boolean((await readRevoked())[h]);
  }
  const FIREBASE_CONFIG_FILE = path.resolve(rootDir, 'src', 'firebase-applet-config.json');

  let cachedFirebaseApiKey: string | null = null;
  async function getFirebaseApiKey(): Promise<string> {
    if (cachedFirebaseApiKey !== null) return cachedFirebaseApiKey;
    try {
      const raw = await fs.readFile(FIREBASE_CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw) as { apiKey?: string };
      cachedFirebaseApiKey = String(parsed.apiKey || '').trim();
    } catch {
      cachedFirebaseApiKey = '';
    }
    return cachedFirebaseApiKey;
  }

  async function readAccounts(): Promise<StaffAccountRecord[]> {
    try {
      const raw = await fs.readFile(STAFF_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as StaffAccountRecord[]) : [];
    } catch {
      return [];
    }
  }

  async function writeAccounts(accounts: StaffAccountRecord[]): Promise<void> {
    const dir = path.dirname(STAFF_FILE);
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${STAFF_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(accounts, null, 2), 'utf8');
    await fs.rename(tmp, STAFF_FILE);
  }

  function verifyCsrfForCookieMutation(req: Request): boolean {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.startsWith('Bearer ')) return true;
    const cookies = parseCookieHeader(req.headers.cookie);
    if (!cookies[STAFF_COOKIE_NAME]) return true;
    const requestedWith = String(req.headers['x-requested-with'] || '').trim();
    if (requestedWith) return true;
    const origin = String(req.headers.origin || '').trim();
    if (!origin) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const fwdHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
      const host = String(req.headers.host || '').trim().toLowerCase();
      return originHost === fwdHost || originHost === host;
    } catch {
      return false;
    }
  }

  async function resolveAuthenticatedCaller(req: Request): Promise<ResolvedStaffCaller | null> {
    const header = String(req.headers.authorization || '').trim();
    let token = '';
    let authSource: 'bearer' | 'cookie' = 'bearer';
    if (header.startsWith('Bearer ')) {
      token = header.slice(7).trim();
      authSource = 'bearer';
    } else {
      const cookies = parseCookieHeader(req.headers.cookie);
      if (cookies[STAFF_COOKIE_NAME]) {
        token = cookies[STAFF_COOKIE_NAME];
        authSource = 'cookie';
      }
    }
    if (!token || await isRevoked(token)) return null;

    const accounts = await readAccounts();

    // 1. Check HMAC server portal token
    const portalPayload = verifyToken(token);
    if (portalPayload) {
      const email = normalizeEmail(portalPayload.email);
      const matched = accounts.find((a) => a.email === email);
      if (matched) {
        if (matched.status !== 'approved' || !matched.active) return null;
        return {
          email: matched.email,
          role: isBootstrapOwnerEmail(matched.email) ? 'owner' : matched.role,
          authSource,
          account: sanitizeAccount({
            ...matched,
            role: isBootstrapOwnerEmail(matched.email) ? 'owner' : matched.role,
          }),
        };
      }
      if (isBootstrapOwnerEmail(email) && portalPayload.sub.startsWith('env-owner-')) {
        const now = Date.now();
        return {
          email,
          role: 'owner',
          authSource,
          account: {
            id: portalPayload.sub,
            name: email === 'adhibbagusnf009@gmail.com' ? 'Owner Adhib' : 'Owner Koji Space',
            phone: '-',
            email,
            authMethod: 'gmail',
            requestedRole: 'owner',
            role: 'owner',
            area: 'Management',
            status: 'approved',
            active: true,
            createdAt: now,
            updatedAt: now,
          },
        };
      }
      return null;
    }

    // 2. Fallback: verify Firebase ID token via Identity Toolkit lookup
    const apiKey = await getFirebaseApiKey();
    if (!apiKey) return null;
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        }
      );
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        users?: Array<{ email?: string; emailVerified?: boolean; localId?: string; displayName?: string }>;
      };
      const fbUser = data.users?.[0];
      if (!fbUser?.email || fbUser.emailVerified !== true) return null;
      const email = normalizeEmail(fbUser.email);
      const matched = accounts.find((a) => a.email === email);
      if (matched && matched.status === 'approved' && matched.active) {
        const role = isBootstrapOwnerEmail(email) ? 'owner' : matched.role;
        return {
          email,
          role,
          authSource,
          account: sanitizeAccount({ ...matched, role }),
        };
      }
      if (isBootstrapOwnerEmail(email)) {
        const now = Date.now();
        return {
          email,
          role: 'owner',
          authSource,
          account: {
            id: `fb-${fbUser.localId || 'owner'}`,
            name: fbUser.displayName || 'Owner Koji Space',
            phone: '-',
            email,
            authMethod: 'gmail',
            requestedRole: 'owner',
            role: 'owner',
            area: 'Management',
            status: 'approved',
            active: true,
            firebaseUid: fbUser.localId,
            createdAt: now,
            updatedAt: now,
          },
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  function registerRoutes(app: Express): void {
  // Public status (no PII/secrets leaked)
  app.get('/api/staff-auth/status', async (_req: Request, res: Response) => {
    const accounts = await readAccounts();
    const hasEnvOwnerPassword = Boolean((process.env.OWNER_PORTAL_PASSWORD || '').trim());
    const claimedOwners = new Set(
      accounts
        .filter((a) => isBootstrapOwnerEmail(a.email) && a.status === 'approved' && Boolean(a.passwordHash))
        .map((a) => a.email)
    );
    const hasUnclaimedOwner =
      !hasEnvOwnerPassword &&
      Array.from(OWNER_BOOTSTRAP_EMAILS).some((email) => !claimedOwners.has(email));
    res.json({ hasUnclaimedOwner });
  });

  // First-run Owner password setup (strictly bootstrap owner emails & unclaimed only)
  app.post('/api/staff-auth/claim-owner', async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim().slice(0, 80);

    if (!isBootstrapOwnerEmail(email)) {
      res.status(403).json({
        error: 'Hanya email Owner resmi KOJI SPACE yang dapat melakukan aktivasi password Owner.',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password minimal 8 karakter dan maksimal 128 karakter.' });
      return;
    }

    const accounts = await readAccounts();
    const existing = accounts.find((a) => a.email === email);
    if (existing && existing.passwordHash) {
      res.status(409).json({
        error: 'Password Owner untuk email ini sudah diaktivasi. Silakan langsung masuk.',
      });
      return;
    }

    const now = Date.now();
    const record: StaffAccountRecord = {
      id: existing?.id || `owner-${crypto.randomBytes(6).toString('hex')}`,
      name: name || (email === 'adhibbagusnf009@gmail.com' ? 'Owner Adhib' : 'Owner Koji Space'),
      phone: existing?.phone || '-',
      email,
      passwordHash: hashPassword(password),
      authMethod: email.endsWith('@gmail.com') ? 'gmail' : 'email',
      requestedRole: 'owner',
      role: 'owner',
      area: 'Management',
      status: 'approved',
      active: true,
      approvedBy: email,
      approvedAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const nextAccounts = existing
      ? accounts.map((a) => (a.email === email ? record : a))
      : [record, ...accounts];
    await writeAccounts(nextAccounts);

    const token = signToken({
      sub: record.id,
      email: record.email,
      role: 'owner',
      iat: now,
      exp: now + TOKEN_TTL_MS,
    });
    setStaffSessionCookie(req, res, token);
    broadcastLiveEvent('staff:updated', { action: 'owner_claimed' });
    res.status(201).json({ token, staff: sanitizeAccount(record) });
  });

  // New Team Member Registration -> Pending Approval
  app.post('/api/staff-auth/register', async (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const phone = String(req.body?.phone || '').trim().slice(0, 25);
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const requestedRoleRaw = String(req.body?.requestedRole || 'barista').trim() as PortalStaffRole;
    const requestedArea = String(req.body?.requestedArea || 'Bar Espresso').trim().slice(0, 60) || 'Bar Espresso';
    const authMethod = req.body?.authMethod === 'gmail' || email.endsWith('@gmail.com') ? 'gmail' : 'email';

    if (name.length < 2) {
      res.status(400).json({ error: 'Nama lengkap minimal 2 karakter.' });
      return;
    }
    if (!/^[+0-9\s()-]{7,25}$/.test(phone)) {
      res.status(400).json({ error: 'Nomor HP / WhatsApp tidak valid (contoh: 081234567890).' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Format email / Gmail tidak valid.' });
      return;
    }
    if (isBootstrapOwnerEmail(email)) {
      res.status(409).json({
        error: 'Email ini terdaftar sebagai Owner utama. Gunakan menu Masuk atau Aktivasi Owner.',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password minimal 8 karakter.' });
      return;
    }
    if (!VALID_REQUEST_ROLES.has(requestedRoleRaw)) {
      res.status(400).json({ error: 'Pilihan role tim tidak valid.' });
      return;
    }

    const accounts = await readAccounts();
    const existing = accounts.find((a) => a.email === email);
    if (existing) {
      if (existing.status === 'approved' && existing.active) {
        res.status(409).json({
          error: 'Email ini sudah disetujui sebagai tim aktif. Silakan langsung login.',
        });
        return;
      }
      if (existing.status === 'pending') {
        res.status(409).json({
          error: 'Pengajuan akses untuk email ini sudah dikirim dan sedang menunggu persetujuan Owner / Manager.',
        });
        return;
      }
    }

    const now = Date.now();
    const record: StaffAccountRecord = {
      id: existing?.id || `stf-${crypto.randomBytes(6).toString('hex')}`,
      name,
      phone,
      email,
      passwordHash: hashPassword(password),
      authMethod,
      requestedRole: requestedRoleRaw,
      role: requestedRoleRaw,
      area: requestedArea,
      status: 'pending',
      active: false,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const nextAccounts = existing
      ? accounts.map((a) => (a.email === email ? record : a))
      : [record, ...accounts];
    await writeAccounts(nextAccounts);
    broadcastLiveEvent('staff:updated', { action: 'registered', id: record.id });

    res.status(201).json({
      ok: true,
      staff: sanitizeAccount(record),
      message: 'Permintaan akses tim berhasil dikirim dan menunggu approval Owner / Manager.',
    });
  });

  // Email + Password Staff Login
  app.post('/api/staff-auth/login', async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: 'Masukkan email dan password dengan benar.' });
      return;
    }

    const accounts = await readAccounts();
    const record = accounts.find((a) => a.email === email);

    // Optional env-configured owner password override
    const envOwnerPw = (process.env.OWNER_PORTAL_PASSWORD || '').trim();
    if (isBootstrapOwnerEmail(email) && envOwnerPw && timingSafeCompareText(password, envOwnerPw)) {
      const now = Date.now();
      const safeOwner: SafeStaffAccount = record
        ? sanitizeAccount({ ...record, role: 'owner', status: 'approved', active: true })
        : {
            id: `env-owner-${crypto.createHash('sha256').update(email).digest('hex').slice(0, 10)}`,
            name: email === 'adhibbagusnf009@gmail.com' ? 'Owner Adhib' : 'Owner Koji Space',
            phone: '-',
            email,
            authMethod: 'gmail',
            requestedRole: 'owner',
            role: 'owner',
            area: 'Management',
            status: 'approved',
            active: true,
            createdAt: now,
            updatedAt: now,
          };
      const token = signToken({
        sub: safeOwner.id,
        email: safeOwner.email,
        role: 'owner',
        iat: now,
        exp: now + TOKEN_TTL_MS,
      });
      setStaffSessionCookie(req, res, token);
      res.json({ token, staff: safeOwner });
      return;
    }

    if (!record || !verifyPassword(password, record.passwordHash)) {
      if (isBootstrapOwnerEmail(email) && !record) {
        res.status(401).json({
          error: 'Akun Owner belum memiliki password portal. Klik "Aktivasi Password Owner" di bawah untuk mengatur password pertama kali.',
          code: 'OWNER_UNCLAIMED',
        });
        return;
      }
      res.status(401).json({ error: 'Email atau password tidak sesuai.' });
      return;
    }

    if (record.status === 'pending') {
      res.status(403).json({
        error: `Halo ${record.name}, pengajuan akun tim kamu masih menunggu persetujuan Owner / Manager KOJI SPACE.`,
        code: 'PENDING_APPROVAL',
        staffName: record.name,
        requestedRole: record.requestedRole,
      });
      return;
    }

    if (record.status === 'rejected') {
      res.status(403).json({
        error: record.rejectionReason
          ? `Pengajuan akses ditolak: ${record.rejectionReason}`
          : 'Pengajuan akses tidak disetujui oleh Owner / Manager.',
        code: 'REJECTED',
      });
      return;
    }

    if (!record.active) {
      res.status(403).json({
        error: 'Akun staf sedang dinonaktifkan oleh Owner / Manager.',
        code: 'INACTIVE',
      });
      return;
    }

    const effectiveRole: PortalStaffRole = isBootstrapOwnerEmail(record.email) ? 'owner' : record.role;
    const now = Date.now();
    const token = signToken({
      sub: record.id,
      email: record.email,
      role: effectiveRole,
      iat: now,
      exp: now + TOKEN_TTL_MS,
    });

    setStaffSessionCookie(req, res, token);
    res.json({
      token,
      staff: sanitizeAccount({ ...record, role: effectiveRole }),
    });
  });

  // Logout & clear HttpOnly session cookie
  app.post('/api/staff-auth/logout', async (req: Request, res: Response) => { const h=String(req.headers.authorization||'').trim(); const c=parseCookieHeader(req.headers.cookie); const t=h.startsWith('Bearer ')?h.slice(7).trim():(c[STAFF_COOKIE_NAME]||''); if(t){const pl=verifyToken(t); await revokeTok(t, pl?.exp||Date.now()+TOKEN_TTL_MS);} clearStaffSessionCookie(req, res); res.json({ ok: true }); });

  // Verify Bearer token or HttpOnly session cookie (supports refresh persistence)
  app.get('/api/staff-auth/me', async (req: Request, res: Response) => {
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sesi staf tidak valid atau telah berakhir.' });
      return;
    }
    res.json({ staff: caller.account });
  });

  // Change own portal password (requires valid session & current password)
  app.post('/api/staff-auth/change-password', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sesi staf tidak valid. Silakan masuk ulang.' });
      return;
    }

    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!currentPassword) {
      res.status(400).json({ error: 'Masukkan password saat ini terlebih dahulu.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password baru minimal 8 karakter dan maksimal 128 karakter.' });
      return;
    }

    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.email === caller.email);
    const envOwnerPw = (process.env.OWNER_PORTAL_PASSWORD || '').trim();
    const currentMatchesRecord =
      idx !== -1 && accounts[idx].passwordHash
        ? verifyPassword(currentPassword, accounts[idx].passwordHash)
        : false;
    const currentMatchesEnv =
      isBootstrapOwnerEmail(caller.email) &&
      Boolean(envOwnerPw) &&
      timingSafeCompareText(currentPassword, envOwnerPw);

    if (!currentMatchesRecord && !currentMatchesEnv) {
      res.status(401).json({ error: 'Password saat ini tidak sesuai.' });
      return;
    }

    const now = Date.now();
    const nextHash = hashPassword(newPassword);
    if (idx !== -1) {
      accounts[idx] = {
        ...accounts[idx],
        passwordHash: nextHash,
        updatedAt: now,
      };
      await writeAccounts(accounts);
    } else if (isBootstrapOwnerEmail(caller.email)) {
      const record: StaffAccountRecord = {
        id: `owner-${crypto.randomBytes(6).toString('hex')}`,
        name: caller.account.name || 'Owner Koji Space',
        phone: '-',
        email: caller.email,
        passwordHash: nextHash,
        authMethod: caller.email.endsWith('@gmail.com') ? 'gmail' : 'email',
        requestedRole: 'owner',
        role: 'owner',
        area: 'Management',
        status: 'approved',
        active: true,
        approvedBy: caller.email,
        approvedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await writeAccounts([record, ...accounts]);
    } else {
      res.status(404).json({ error: 'Akun portal email/password tidak ditemukan.' });
      return;
    }

    broadcastLiveEvent('staff:updated', { action: 'password_changed', email: caller.email });
    res.json({ ok: true, message: 'Password berhasil diperbarui.' });
  });

  // Minimal read-only staff directory for HR/Shift/Payroll pickers (Owner / Manager / Admin)
  app.get('/api/staff-auth/directory', async (req: Request, res: Response) => {
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || (caller.role !== 'owner' && caller.role !== 'manager' && caller.role !== 'admin')) {
      res.status(403).json({ error: 'Akses direktori tim terbatas.' });
      return;
    }
    const accounts = await readAccounts();
    res.json({
      staff: accounts
        .filter((a) => a.status === 'approved' && a.active)
        .map((a) => ({ id: a.id, name: a.name, role: a.role, area: a.area })),
    });
  });

  // List team accounts & pending approval queue (Owner only)
  app.get('/api/staff-auth/requests', async (req: Request, res: Response) => {
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat mengelola akun dan antrean akses tim.' });
      return;
    }
    const accounts = await readAccounts();
    res.json({ staff: accounts.map(sanitizeAccount) });
  });

  // Approve team request (Owner only)
  app.post('/api/staff-auth/approve', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat menyetujui akses tim.' });
      return;
    }

    const id = String(req.body?.id || '').trim();
    const role = String(req.body?.role || '').trim() as PortalStaffRole;
    const area = String(req.body?.area || '').trim().slice(0, 60);
    if (!id) {
      res.status(400).json({ error: 'ID permintaan staf tidak valid.' });
      return;
    }
    if (role && !VALID_ASSIGNABLE_ROLES.has(role)) {
      res.status(400).json({ error: 'Role tim tidak valid.' });
      return;
    }
    if (role === 'owner' && caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat menetapkan role Owner.' });
      return;
    }

    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Data pengajuan tim tidak ditemukan.' });
      return;
    }

    const now = Date.now();
    const existing = accounts[idx];
    const updated: StaffAccountRecord = {
      ...existing,
      role: role || existing.requestedRole || existing.role,
      area: area || existing.area || 'Bar Espresso',
      status: 'approved',
      active: true,
      rejectionReason: undefined,
      approvedBy: caller.email,
      approvedAt: now,
      updatedAt: now,
    };
    accounts[idx] = updated;
    await writeAccounts(accounts);
    broadcastLiveEvent('staff:updated', { action: 'approved', id: updated.id });
    res.json({ staff: sanitizeAccount(updated) });
  });

  // Reject team request (Owner only)
  app.post('/api/staff-auth/reject', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat menolak permintaan akses.' });
      return;
    }

    const id = String(req.body?.id || '').trim();
    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    if (!id) {
      res.status(400).json({ error: 'ID permintaan staf tidak valid.' });
      return;
    }

    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Data pengajuan tim tidak ditemukan.' });
      return;
    }
    if (isBootstrapOwnerEmail(accounts[idx].email)) {
      res.status(403).json({ error: 'Akun Owner utama tidak dapat ditolak.' });
      return;
    }

    const updated: StaffAccountRecord = {
      ...accounts[idx],
      status: 'rejected',
      active: false,
      rejectionReason: reason || undefined,
      updatedAt: Date.now(),
    };
    accounts[idx] = updated;
    await writeAccounts(accounts);
    broadcastLiveEvent('staff:updated', { action: 'rejected', id: updated.id });
    res.json({ staff: sanitizeAccount(updated) });
  });

  // Toggle active status (Owner only)
  app.post('/api/staff-auth/toggle-active', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat mengubah status aktif tim.' });
      return;
    }

    const id = String(req.body?.id || '').trim();
    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun staf tidak ditemukan.' });
      return;
    }
    if (accounts[idx].email === caller.email || isBootstrapOwnerEmail(accounts[idx].email)) {
      res.status(403).json({ error: 'Tidak dapat menonaktifkan akun Owner sendiri.' });
      return;
    }

    const updated: StaffAccountRecord = {
      ...accounts[idx],
      active: !accounts[idx].active,
      updatedAt: Date.now(),
    };
    accounts[idx] = updated;
    await writeAccounts(accounts);
    broadcastLiveEvent('staff:updated', { action: 'toggled', id: updated.id });
    res.json({ staff: sanitizeAccount(updated) });
  });

  // Delete staff account (Owner only)
  app.delete('/api/staff-auth/accounts/:id', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat menghapus akun staf.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    const accounts = await readAccounts();
    const target = accounts.find((a) => a.id === id);
    if (!target) {
      res.status(404).json({ error: 'Akun staf tidak ditemukan.' });
      return;
    }
    if (target.email === caller.email || isBootstrapOwnerEmail(target.email)) {
      res.status(403).json({ error: 'Tidak dapat menghapus akun Owner utama.' });
      return;
    }

    await writeAccounts(accounts.filter((a) => a.id !== id));
    broadcastLiveEvent('staff:updated', { action: 'deleted', id });
    res.json({ ok: true });
  });

  // Update staff role & area (Owner only)
  app.post('/api/staff-auth/update-role', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat mengubah role akun.' });
      return;
    }
    const id = String(req.body?.id || '').trim();
    const role = String(req.body?.role || '').trim() as PortalStaffRole;
    const area = String(req.body?.area || '').trim().slice(0, 60);
    if (!id || !VALID_ASSIGNABLE_ROLES.has(role)) {
      res.status(400).json({ error: 'ID akun atau role tidak valid.' });
      return;
    }
    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun staf tidak ditemukan.' });
      return;
    }
    if (isBootstrapOwnerEmail(accounts[idx].email) && role !== 'owner') {
      res.status(403).json({ error: 'Role akun Owner utama tidak dapat diturunkan.' });
      return;
    }
    const updated: StaffAccountRecord = {
      ...accounts[idx],
      role,
      area: area || accounts[idx].area,
      updatedAt: Date.now(),
    };
    accounts[idx] = updated;
    await writeAccounts(accounts);
    broadcastLiveEvent('staff:updated', { action: 'role_updated', id: updated.id });
    res.json({ staff: sanitizeAccount(updated) });
  });

  // Admin reset password for a staff account (Owner only)
  app.post('/api/staff-auth/admin-reset-password', async (req: Request, res: Response) => {
    if (!verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const caller = await resolveAuthenticatedCaller(req);
    if (!caller || caller.role !== 'owner') {
      res.status(403).json({ error: 'Hanya Owner yang dapat mereset password akun tim.' });
      return;
    }
    const id = String(req.body?.id || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!id || newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'ID akun wajib diisi dan password baru minimal 8 karakter.' });
      return;
    }
    const accounts = await readAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun staf tidak ditemukan.' });
      return;
    }
    if (isBootstrapOwnerEmail(accounts[idx].email) && accounts[idx].email !== caller.email) {
      res.status(403).json({ error: 'Tidak dapat mereset password Owner utama lain.' });
      return;
    }
    accounts[idx] = {
      ...accounts[idx],
      passwordHash: hashPassword(newPassword),
      updatedAt: Date.now(),
    };
    await writeAccounts(accounts);
    broadcastLiveEvent('staff:updated', { action: 'password_reset', id: accounts[idx].id });
    res.json({ ok: true, message: `Password akun ${accounts[idx].name} berhasil direset.` });
  });
  }

  return {
    registerRoutes,
    resolveAuthenticatedCaller,
    verifyCsrfForCookieMutation,
  };
}

export function registerStaffAuthRoutes(app: Express, rootDir: string): void {
  createStaffAuthModule(rootDir).registerRoutes(app);
}
