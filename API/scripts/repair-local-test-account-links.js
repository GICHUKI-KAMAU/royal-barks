import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const testAccounts = [
  { email: "test.member1@royalbarks.test", memberName: "TEST MEMBER 01", status: "ACTIVE" },
  { email: "test.member2@royalbarks.test", memberName: "TEST MEMBER 02", status: "ACTIVE" },
  { email: "test.member3@royalbarks.test", memberName: "TEST MEMBER 03", status: "ACTIVE" },
  { email: "test.treasurer@royalbarks.test", memberName: "TEST TREASURER", status: "DORMANT" },
  {
    email: "test.coordinator@royalbarks.test",
    memberName: "TEST CHAMA COORDINATOR",
    status: "DORMANT",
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
  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);

  if (!localHosts.has(url.hostname) || databaseName !== "royal_barks") {
    throw new Error("This repair only runs against the local royal_barks database.");
  }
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
    throw new Error("Expected exactly one active Admin; no account links were changed.");
  }

  return result.rows[0].id;
}

async function findTestProfiles(client) {
  const emails = testAccounts.map((account) => account.email);
  const result = await client.query(
    `SELECT id,email,member_id FROM public.profiles WHERE email = ANY($1::text[])`,
    [emails],
  );
  const profilesByEmail = new Map(
    result.rows.map((profile) => [profile.email.toLowerCase(), profile]),
  );
  const missing = emails.filter((email) => !profilesByEmail.has(email.toLowerCase()));

  if (missing.length) {
    throw new Error(
      `Missing seeded test accounts: ${missing.join(", ")}. No account links changed.`,
    );
  }

  return profilesByEmail;
}

async function findOrCreateMember(client, account, timestamp, effectiveDate) {
  const found = await client.query("SELECT id FROM public.members WHERE name = $1", [
    account.memberName,
  ]);

  if (found.rowCount) return found.rows[0].id;

  const inserted = await client.query(
    "INSERT INTO public.members(name,status,created_at) VALUES($1,$2,$3) RETURNING id",
    [account.memberName, account.status, timestamp],
  );
  const memberId = inserted.rows[0].id;

  await client.query(
    `INSERT INTO public.status_history
      (member_id,previous_status,new_status,effective_date,reason,official,created_at)
     VALUES($1,'STATUS TO CONFIRM',$2,$3,'Local access testing','test-account-repair',$4)`,
    [memberId, account.status, effectiveDate, timestamp],
  );

  return memberId;
}

async function linkProfile(client, profile, account, adminId, timestamp, effectiveDate) {
  if (profile.member_id) {
    const linkedMember = await client.query("SELECT id FROM public.members WHERE id=$1", [
      profile.member_id,
    ]);

    if (!linkedMember.rowCount) {
      throw new Error(`${account.email} links to a missing member record.`);
    }

    return { email: account.email, result: "already linked" };
  }

  const memberId = await findOrCreateMember(client, account, timestamp, effectiveDate);
  const existingLink = await client.query(
    "SELECT id FROM public.profiles WHERE member_id=$1 AND id<>$2",
    [memberId, profile.id],
  );

  if (existingLink.rowCount) {
    throw new Error(`${account.memberName} is already linked to another account.`);
  }

  const updated = await client.query(
    "UPDATE public.profiles SET member_id=$1,updated_at=$2 WHERE id=$3 AND member_id IS NULL RETURNING id",
    [memberId, timestamp, profile.id],
  );

  if (!updated.rowCount) {
    throw new Error(`${account.email} changed while its test link was being repaired.`);
  }

  const details = JSON.stringify({
    email: account.email,
    previous_member_id: null,
    new_member_id: memberId,
    test_fixture: true,
  });
  await client.query(
    `INSERT INTO public.auth_audit(actor_profile_id,target_profile_id,action,details_json,created_at)
     VALUES($1,$2,'member_link_changed',$3,$4)`,
    [adminId, profile.id, details, timestamp],
  );
  await client.query(
    `INSERT INTO public.audit_log(event,actor,entity,entity_id,details_json,created_at)
     VALUES('test_account_member_linked',$1,'profile',$2,$3,$4)`,
    [String(adminId), profile.id, details, timestamp],
  );

  return { email: account.email, result: `linked to ${account.memberName} (${account.status})` };
}

async function repairTestAccountLinks(client) {
  const adminId = await findActiveAdmin(client);
  const profiles = await findTestProfiles(client);
  const timestamp = new Date().toISOString();
  const effectiveDate = nairobiDate();
  const changes = [];

  for (const account of testAccounts) {
    const profile = profiles.get(account.email.toLowerCase());
    changes.push(await linkProfile(client, profile, account, adminId, timestamp, effectiveDate));
  }

  return changes;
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
    const changes = await repairTestAccountLinks(client);
    await client.query("COMMIT");
    console.log(JSON.stringify({ database: "local royal_barks", changes }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Test account link repair failed: ${error.message}`);
  process.exitCode = 1;
});
