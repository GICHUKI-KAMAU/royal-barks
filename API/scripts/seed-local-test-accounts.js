import { randomBytes, randomUUID, scrypt as scryptCallback } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const scrypt = promisify(scryptCallback);
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const accounts = [
  {
    email: "test.member1@royalbarks.test",
    displayName: "TEST Member 01",
    role: "MEMBER",
    memberName: "TEST MEMBER 01",
  },
  {
    email: "test.member2@royalbarks.test",
    displayName: "TEST Member 02",
    role: "MEMBER",
    memberName: "TEST MEMBER 02",
  },
  {
    email: "test.member3@royalbarks.test",
    displayName: "TEST Member 03",
    role: "MEMBER",
    memberName: "TEST MEMBER 03",
  },
  {
    email: "test.treasurer@royalbarks.test",
    displayName: "TEST Treasurer",
    role: "TREASURER",
    memberName: "TEST TREASURER",
    memberStatus: "DORMANT",
  },
  {
    email: "test.coordinator@royalbarks.test",
    displayName: "TEST Chama Coordinator",
    role: "CHAMA_COORDINATOR",
    memberName: "TEST CHAMA COORDINATOR",
    memberStatus: "DORMANT",
  },
];

function loadEnvironment() {
  try {
    process.loadEnvFile(path.join(repositoryRoot, ".env"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function assertLocalDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required.");
  }

  const url = new URL(process.env.DATABASE_URL);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1"]);

  if (!loopbackHosts.has(url.hostname) || databaseName !== "royal_barks") {
    throw new Error("This script only seeds the local royal_barks database.");
  }
}

function createPassword() {
  return randomBytes(18).toString("base64url");
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function nairobiDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function findActiveAdmin(client) {
  const result = await client.query(`
    SELECT p.id
    FROM public.profiles p
    JOIN public.role_assignments r ON r.profile_id = p.id
    WHERE r.role = 'ADMIN' AND p.account_status = 'ACTIVE'
  `);

  if (result.rowCount !== 1) {
    throw new Error("Expected exactly one active Admin; no test accounts were created.");
  }

  return result.rows[0].id;
}

async function assertAccountsNotSeeded(client) {
  const existing = await client.query(
    "SELECT 1 FROM public.profiles WHERE email = ANY($1::text[])",
    [accounts.map((account) => account.email)],
  );

  if (existing.rowCount > 0) {
    throw new Error("Test accounts already exist; no credentials were changed.");
  }
}

async function createMember(client, account, timestamp, effectiveDate) {
  if (!account.memberName) return null;
  const status = account.memberStatus || "ACTIVE";

  const member = await client.query(
    "INSERT INTO public.members(name,status,created_at) VALUES($1,$2,$3) RETURNING id",
    [account.memberName, status, timestamp],
  );
  const memberId = member.rows[0].id;

  await client.query(
    `INSERT INTO public.status_history
      (member_id,previous_status,new_status,effective_date,reason,official,created_at)
     VALUES($1,'STATUS TO CONFIRM',$2,$3,'Local access testing','test-seed',$4)`,
    [memberId, status, effectiveDate, timestamp],
  );

  return memberId;
}

async function createProfile(client, account, memberId, adminId, timestamp) {
  const password = createPassword();
  const passwordHash = await hashPassword(password);
  const profile = await client.query(
    `INSERT INTO public.profiles
      (auth_user_id,member_id,display_name,email,password_hash,account_status,
       email_verified_at,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,'ACTIVE',$6,$6,$6) RETURNING id`,
    [randomUUID(), memberId, account.displayName, account.email, passwordHash, timestamp],
  );
  const profileId = profile.rows[0].id;

  await client.query(
    `INSERT INTO public.role_assignments(profile_id,role,assigned_by,assigned_at)
     VALUES($1,$2,$3,$4)`,
    [profileId, account.role, adminId, timestamp],
  );
  await client.query(
    `INSERT INTO public.auth_audit
      (actor_profile_id,target_profile_id,action,details_json,created_at)
     VALUES($1,$2,'test_account_seeded',$3,$4)`,
    [adminId, profileId, JSON.stringify({ role: account.role, test_fixture: true }), timestamp],
  );
  await client.query(
    `INSERT INTO public.audit_log(event,actor,entity,entity_id,details_json,created_at)
     VALUES('test_account_seeded',$1,'profile',$2,$3,$4)`,
    [
      String(adminId),
      profileId,
      JSON.stringify({ email: account.email, role: account.role }),
      timestamp,
    ],
  );

  return { email: account.email, password, role: account.role };
}

async function seedAccounts(client) {
  const timestamp = new Date().toISOString();
  const effectiveDate = nairobiDate();
  const adminId = await findActiveAdmin(client);
  await assertAccountsNotSeeded(client);
  const credentials = [];

  for (const account of accounts) {
    const memberId = await createMember(client, account, timestamp, effectiveDate);
    credentials.push(await createProfile(client, account, memberId, adminId, timestamp));
  }

  return credentials;
}

async function main() {
  loadEnvironment();
  assertLocalDatabase();

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "false" ? undefined : { rejectUnauthorized: true },
  });
  await client.connect();
  await client.query("BEGIN");

  try {
    const credentials = await seedAccounts(client);
    await client.query("COMMIT");
    console.log(JSON.stringify({ database: "local royal_barks", accounts: credentials }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Test account seeding failed: ${error.message}`);
  process.exitCode = 1;
});
