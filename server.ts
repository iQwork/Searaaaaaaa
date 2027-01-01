import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// Read public Firebase web config for ID token verification & Firestore REST persistence
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig: { projectId: string; firestoreDatabaseId?: string } = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'))
  : { projectId: '' };

const ROOT_OWNER_EMAIL = 'yaser20094as@gmail.com';
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

// Session signing secret: env var or ephemeral in-memory CSPRNG key
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredPasscodeHash {
  salt: string;
  hash: string;
}

function hashCode(code: string): StoredPasscodeHash {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(code, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyAgainstHash(code: string, record: StoredPasscodeHash): boolean {
  const derived = crypto.scryptSync(code, record.salt, 64);
  const expected = Buffer.from(record.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyEnvCode(code: string, envCode: string): boolean {
  const a = crypto.createHash('sha256').update(code).digest();
  const b = crypto.createHash('sha256').update(envCode).digest();
  return crypto.timingSafeEqual(a, b);
}

function signVaultToken(uid: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid,
      email,
      scope: 'root_vault',
      exp: Date.now() + 8 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyVaultToken(token: string): { uid: string; email: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (parsed.scope !== 'root_vault' || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function verifyRootFirebaseIdToken(
  req: express.Request
): Promise<{ uid: string; email: string; idToken: string; authTime: number } | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || !firebaseConfig.projectId) return null;
  try {
    const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
      audience: firebaseConfig.projectId,
    });
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const emailVerified = payload.email_verified === true;
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
    if (!uid || !emailVerified || email !== ROOT_OWNER_EMAIL) return null;
    return { uid, email, idToken, authTime };
  } catch {
    return null;
  }
}

function getRootVaultDocUrl(): string {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(dbId)}/documents/rootVaultConfig/primary`;
}

async function readStoredPasscodeFromFirestore(idToken: string): Promise<StoredPasscodeHash | null> {
  if (!firebaseConfig.projectId) return null;
  const res = await fetch(getRootVaultDocUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Firestore read failed (${res.status})`);
  }
  const json = (await res.json()) as {
    fields?: { salt?: { stringValue?: string }; hash?: { stringValue?: string } };
  };
  const salt = json.fields?.salt?.stringValue;
  const hash = json.fields?.hash?.stringValue;
  if (!salt || !hash) return null;
  return { salt, hash };
}

async function writeStoredPasscodeToFirestore(
  idToken: string,
  record: StoredPasscodeHash
): Promise<void> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(dbId)}/documents:commit`;
  const docName = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/rootVaultConfig/primary`;

  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: {
              salt: { stringValue: record.salt },
              hash: { stringValue: record.hash },
            },
          },
          updateTransforms: [
            {
              fieldPath: 'updatedAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore write failed (${res.status}): ${body.slice(0, 180)}`);
  }
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'ceramic-commerce' });
});

// Public status (never reveals secrets or hash)
app.get('/api/owner/status', async (req, res) => {
  const envConfigured = Boolean(
    process.env.ROOT_OWNER_ACCESS_CODE && process.env.ROOT_OWNER_ACCESS_CODE.trim().length > 0
  );
  if (envConfigured) {
    res.json({ envConfigured: true, passcodeConfigured: true, bootstrapRequired: false });
    return;
  }

  // If authenticated Root Owner calls status, check persistent Firestore record
  const identity = await verifyRootFirebaseIdToken(req);
  if (identity) {
    try {
      const stored = await readStoredPasscodeFromFirestore(identity.idToken);
      res.json({
        envConfigured: false,
        passcodeConfigured: Boolean(stored),
        bootstrapRequired: !stored,
      });
      return;
    } catch {
      res.json({ envConfigured: false, passcodeConfigured: false, bootstrapRequired: true });
      return;
    }
  }

  res.json({ envConfigured: false, passcodeConfigured: false, bootstrapRequired: false });
});

// First-run persistent setup stored as salted scrypt hash in Firestore rootVaultConfig/primary
app.post('/api/owner/bootstrap', async (req, res) => {
  const identity = await verifyRootFirebaseIdToken(req);
  if (!identity) {
    res.status(403).json({ error: 'غير مصرح. يرجى تسجيل الدخول بحساب المبرمج الموثّق أولاً.' });
    return;
  }

  const envCode = (process.env.ROOT_OWNER_ACCESS_CODE || '').trim();
  if (envCode.length > 0) {
    res.status(409).json({ error: 'رمز الدخول مضبوط مسبقاً عبر إعدادات البيئة.' });
    return;
  }

  try {
    const existing = await readStoredPasscodeFromFirestore(identity.idToken);
    if (existing) {
      res.status(409).json({ error: 'تم إنشاء رمز الدخول الدائم مسبقاً. أدخل رمزك الحالي للدخول.' });
      return;
    }

    const accessCode = typeof req.body?.accessCode === 'string' ? req.body.accessCode.trim() : '';
    if (accessCode.length < 6 || accessCode.length > 64) {
      res.status(400).json({ error: 'يجب أن يتراوح رمز الدخول بين 6 و 64 حرفاً.' });
      return;
    }

    const hashed = hashCode(accessCode);
    await writeStoredPasscodeToFirestore(identity.idToken, hashed);
    const vaultToken = signVaultToken(identity.uid, identity.email);
    res.json({ ok: true, vaultToken });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'تعذر حفظ رمز الدخول الدائم في قاعدة البيانات.' });
  }
});

// Verify Root Owner secondary access code against env var or persistent Firestore scrypt hash
app.post('/api/owner/verify', async (req, res) => {
  const identity = await verifyRootFirebaseIdToken(req);
  if (!identity) {
    res.status(403).json({ error: 'غير مصرح. هذا المسار مخصص حصراً لمالك النظام الموثق.' });
    return;
  }
  const accessCode = typeof req.body?.accessCode === 'string' ? req.body.accessCode.trim() : '';
  if (!accessCode || accessCode.length > 64) {
    res.status(400).json({ error: 'أدخل رمز الدخول الخاص.' });
    return;
  }

  const envCode = (process.env.ROOT_OWNER_ACCESS_CODE || '').trim();
  let valid = false;

  if (envCode.length > 0) {
    valid = verifyEnvCode(accessCode, envCode);
  } else {
    try {
      const stored = await readStoredPasscodeFromFirestore(identity.idToken);
      if (!stored) {
        res.status(409).json({ error: 'يرجى تعيين رمز الدخول الدائم أولاً.' });
        return;
      }
      valid = verifyAgainstHash(accessCode, stored);
    } catch (err) {
      console.error('Verify read error:', err);
      res.status(500).json({ error: 'تعذر التحقق من قاعدة البيانات.' });
      return;
    }
  }

  if (!valid) {
    res.status(401).json({ error: 'رمز الدخول الخاص غير صحيح.' });
    return;
  }

  const vaultToken = signVaultToken(identity.uid, identity.email);
  res.json({ ok: true, vaultToken });
});

// Rotate persistent Root Owner access code directly inside the app (no env secret needed)
app.post('/api/owner/change-code', async (req, res) => {
  const identity = await verifyRootFirebaseIdToken(req);
  if (!identity) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const envCode = (process.env.ROOT_OWNER_ACCESS_CODE || '').trim();
  if (envCode.length > 0) {
    res.status(409).json({ error: 'الرمز الحالي مُدار عبر متغير بيئة.' });
    return;
  }

  const currentCode = typeof req.body?.currentCode === 'string' ? req.body.currentCode.trim() : '';
  const newCode = typeof req.body?.newCode === 'string' ? req.body.newCode.trim() : '';
  if (newCode.length < 6 || newCode.length > 64) {
    res.status(400).json({ error: 'يجب أن يتراوح الرمز الجديد بين 6 و 64 حرفاً.' });
    return;
  }

  try {
    const stored = await readStoredPasscodeFromFirestore(identity.idToken);
    if (stored && !verifyAgainstHash(currentCode, stored)) {
      res.status(401).json({ error: 'رمز الدخول الحالي غير صحيح.' });
      return;
    }
    const nextHash = hashCode(newCode);
    await writeStoredPasscodeToFirestore(identity.idToken, nextHash);
    res.json({ ok: true });
  } catch (err) {
    console.error('Change code error:', err);
    res.status(500).json({ error: 'تعذر تحديث رمز الدخول الدائم.' });
  }
});

// Reset forgotten persistent Root Owner access code via fresh step-up re-authentication (auth_time <= 5 min)
app.post('/api/owner/reset-code', async (req, res) => {
  const identity = await verifyRootFirebaseIdToken(req);
  if (!identity) {
    res.status(403).json({ error: 'غير مصرح. يرجى تسجيل الدخول بحساب المبرمج الموثّق أولاً.' });
    return;
  }
  const envCode = (process.env.ROOT_OWNER_ACCESS_CODE || '').trim();
  if (envCode.length > 0) {
    res.status(409).json({ error: 'الرمز الحالي مُدار عبر متغير بيئة ROOT_OWNER_ACCESS_CODE.' });
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!identity.authTime || nowSec - identity.authTime > 300 || identity.authTime > nowSec + 60) {
    res.status(401).json({ error: 'يرجى تأكيد كلمة مرور حسابك مجدداً قبل إعادة تعيين رمز الدخول.' });
    return;
  }

  const newCode = typeof req.body?.newCode === 'string' ? req.body.newCode.trim() : '';
  if (newCode.length < 6 || newCode.length > 64) {
    res.status(400).json({ error: 'يجب أن يتراوح الرمز الجديد بين 6 و 64 حرفاً.' });
    return;
  }

  try {
    const nextHash = hashCode(newCode);
    await writeStoredPasscodeToFirestore(identity.idToken, nextHash);
    const vaultToken = signVaultToken(identity.uid, identity.email);
    res.json({ ok: true, vaultToken });
  } catch (err) {
    console.error('Reset code error:', err);
    res.status(500).json({ error: 'تعذر إعادة تعيين رمز الدخول الدائم.' });
  }
});

// Validate active Root Vault session token
app.post('/api/owner/check-session', async (req, res) => {
  const identity = await verifyRootFirebaseIdToken(req);
  if (!identity) {
    res.status(403).json({ valid: false });
    return;
  }
  const vaultToken = typeof req.body?.vaultToken === 'string' ? req.body.vaultToken : '';
  const verified = verifyVaultToken(vaultToken);
  if (!verified || verified.uid !== identity.uid) {
    res.status(401).json({ valid: false });
    return;
  }
  res.json({ valid: true, expiresAt: verified.exp });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Ceramic Commerce server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
