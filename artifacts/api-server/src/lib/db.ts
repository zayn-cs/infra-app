import { logger } from "./logger";

const USE_SQLITE = !process.env.DATABASE_URL;

type QueryResult = { rows: Record<string, unknown>[] };
type QueryFn = (sql: string, params?: unknown[]) => Promise<QueryResult>;

let _query: QueryFn;
export let pool: unknown = null;

function splitConcatArgs(argsStr: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let inStr = false;
  let strChar = "";
  let current = "";
  for (const ch of argsStr) {
    if (inStr) {
      current += ch;
      if (ch === strChar) inStr = false;
    } else if (ch === "'" || ch === '"') {
      inStr = true;
      strChar = ch;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth--;
      current += ch;
    } else if (ch === "," && depth === 0) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function pgToSqlite(sql: string): string {
  let s = sql.replace(/\$\d+/g, "?");
  s = s.replace(/\bNOW\(\)/gi, "CURRENT_TIMESTAMP");
  // Keep CURRENT_DATE as is, as it's a valid literal in SQLite default clauses
  // s = s.replace(/\bCURRENT_DATE\b/g, "date('now')");
  s = s.replace(/\bCONCAT\s*\(([^)]+)\)/gi, (_, args: string) => {
    return "(" + splitConcatArgs(args).join(" || ") + ")";
  });
  // Handle PostgreSQL type casting ::date to DATE()
  s = s.replace(/(\w+)::date/gi, "DATE($1)");
  s = s.replace(/::\w+/g, "");
  // Handle SUBSTRING -> SUBSTR
  s = s.replace(/\bSUBSTRING\b/gi, "SUBSTR");
  // Handle INTERVAL syntax for both date and datetime
  s = s.replace(
    /(CURRENT_TIMESTAMP|CURRENT_DATE|datetime\('now'\)|date\('now'\))\s*-\s*INTERVAL\s*'(\d+)\s+days?'/gi,
    "datetime('now', '-$2 days')"
  );
  return s;
}

async function initSqlite() {
  const path = await import("path");
  const { fileURLToPath } = await import("url");

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const dbPath =
    process.env.SQLITE_PATH ||
    path.join(__dirname, "..", "..", "..", "..", "archivage.db");

  logger.info("Using sql.js for SQLite");
  const initSqlJs = (await import("sql.js")).default;
  const SQL = await initSqlJs();
  const fs = await import("fs");
  let db: any;
  try {
    if (fs.existsSync(dbPath)) {
      const fileBuffer = fs.readFileSync(dbPath);
      db = new SQL.Database(fileBuffer);
    } else {
      db = new SQL.Database();
    }
  } catch {
    db = new SQL.Database();
  }

  _query = async (sql: string, params?: unknown[]): Promise<QueryResult> => {
    const s = pgToSqlite(sql);
    const args = (params || []) as unknown[];
    const isSelect = /^\s*(SELECT|WITH)\s/i.test(s.trim());
    const hasReturning = /\bRETURNING\b/i.test(s);
    try {
      const stmt = db.prepare(s);
      stmt.bind(args);
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) {
        const row: Record<string, unknown> = {};
        const colNames = stmt.getColumnNames();
        const values = stmt.get();
        colNames.forEach((name: string, i: number) => {
          row[name] = values[i];
        });
        rows.push(row);
      }
      stmt.free();
      if (!isSelect) {
        const fs = await import("fs");
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(dbPath, buffer);
      }
      return { rows };
    } catch (err) {
      logger.error({ err, sql: s }, "SQLite query error");
      throw err;
    }
  };

  return db;
}

async function initPostgres() {
  const pg = await import("pg");
  const { Pool } = pg.default;

  const pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl:
      process.env.NODE_ENV === "production"
        ? { rejectUnauthorized: false }
        : false,
  });

  pgPool.on("error", (err: Error) => {
    logger.error({ err }, "Unexpected error on idle PG client");
  });

  pool = pgPool;

  _query = async (sql: string, params?: unknown[]): Promise<QueryResult> => {
    const client = await pgPool.connect();
    try {
      const result = await client.query(sql, params);
      return { rows: result.rows as Record<string, unknown>[] };
    } finally {
      client.release();
    }
  };

  return pgPool;
}

let _db: unknown = null;
export async function initDb() {
  if (_db) return _db;
  if (USE_SQLITE) {
    logger.info("Database mode: SQLite (local)");
    _db = await initSqlite();
  } else {
    logger.info("Database mode: PostgreSQL");
    _db = await initPostgres();
  }
  return _db;
}

export async function query(sql: string, params?: unknown[]): Promise<QueryResult> {
  if (!_query) {
    await initDb();
  }
  return _query!(sql, params);
}

export async function initSchema() {
  await initDb();
  if (USE_SQLITE) {
    await initSqliteSchema();
  } else {
    await initPostgresSchema();
  }

  // Seed default document types
  const types = await query(`SELECT id FROM type_document WHERE lib_type IN ('administratif', 'technique')`);
  if (types.rows.length < 2) {
    await query(`INSERT INTO type_document (lib_type) SELECT 'administratif' WHERE NOT EXISTS (SELECT 1 FROM type_document WHERE lib_type = 'administratif')`);
    await query(`INSERT INTO type_document (lib_type) SELECT 'technique' WHERE NOT EXISTS (SELECT 1 FROM type_document WHERE lib_type = 'technique')`);
  }

  // Migrate old stade values (en_cours -> en cours)
  await query(`UPDATE projet SET stade = 'en cours' WHERE stade = 'en_cours'`).catch(() => {});

  // Ensure user/project columns exist
  const tables = ['projet', 'document', 'lot', 'phase', 'bet'];
  for (const table of tables) {
    try {
      // SQLite doesn't allow non-constant defaults in ALTER TABLE
      const sql = USE_SQLITE 
        ? `ALTER TABLE ${table} ADD COLUMN date_creation TEXT`
        : `ALTER TABLE ${table} ADD COLUMN date_creation TEXT DEFAULT CURRENT_DATE`;
      await query(sql);
    } catch (e) {}
  }

  // User profile migrations
  const userCols = [
    { name: 'tel_pro', type: 'TEXT' },
    { name: 'tel_perso', type: 'TEXT' },
    { name: 'grade', type: 'TEXT' },
    { name: 'adresse', type: 'TEXT' },
    { name: 'is_chef_projet', type: 'INTEGER DEFAULT 0' }
  ];
  for (const col of userCols) {
    try {
      await query(`ALTER TABLE utilisateur ADD COLUMN ${col.name} ${col.type}`);
    } catch (e) {}
  }
}

async function initSqliteSchema() {
  const db = _db;

  logger.info("Initializing SQLite schema...");

  db.exec(`CREATE TABLE IF NOT EXISTS departement (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL)`);

  db.exec(`CREATE TABLE IF NOT EXISTS region (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_region TEXT NOT NULL)`);

  db.exec(`CREATE TABLE IF NOT EXISTS cmd (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_cmd TEXT NOT NULL,
    id_region INTEGER REFERENCES region(id))`);

  db.exec(`CREATE TABLE IF NOT EXISTS utilisateur (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL, prenom TEXT NOT NULL,
    messager TEXT NOT NULL UNIQUE, mot_pass TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'chef_projet', telephone_professional TEXT,
    telephone_personnel TEXT, grade TEXT NOT NULL DEFAULT '',
    adresse TEXT NOT NULL DEFAULT '', is_chef_project INTEGER NOT NULL DEFAULT 0,
    id_departement INTEGER REFERENCES departement(id))`);

  db.exec(`CREATE TABLE IF NOT EXISTS bet (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_bet TEXT NOT NULL,
    adresse TEXT, telephone_fixe TEXT, nom_gerant TEXT,
    prenom_gerant TEXT, telephone_bet TEXT)`);

  db.exec(`CREATE TABLE IF NOT EXISTS unite (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_unite TEXT NOT NULL,
    id_cmd INTEGER REFERENCES cmd(id))`);

  db.exec(`CREATE TABLE IF NOT EXISTS projet (
    id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT, id_unite INTEGER REFERENCES unite(id),
    pa TEXT, numero_op TEXT, montant_delegue REAL DEFAULT 0,
    montant_engagement REAL DEFAULT 0, montant_paiement REAL DEFAULT 0,
    programme TEXT, programme_a_realiser TEXT, stade TEXT, situation_objectif TEXT,
    contrainte TEXT, codification_cc TEXT, id_bet INTEGER REFERENCES bet(id),
    delais INTEGER, debut_etude TEXT, fin_etude TEXT, essais TEXT, fin_prev TEXT,
    observation TEXT, interne TEXT, priorite TEXT, type TEXT,
    reference_priorite TEXT, date_achevement TEXT,
    chef_projet INTEGER REFERENCES utilisateur(id),
    date_creation TEXT DEFAULT (date('now')))`);

  db.exec(`CREATE TABLE IF NOT EXISTS lot (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_lot TEXT NOT NULL,
    id_user INTEGER REFERENCES utilisateur(id),
    id_departement INTEGER REFERENCES departement(id),
    id_projet INTEGER REFERENCES projet(id),
    date_creation TEXT DEFAULT (date('now')))`);

  db.exec(`CREATE TABLE IF NOT EXISTS phase (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome_phase TEXT NOT NULL,
    date_debut TEXT, date_fin TEXT, id_user INTEGER REFERENCES utilisateur(id),
    id_lot INTEGER REFERENCES lot(id),
    date_creation TEXT DEFAULT (date('now')))`);

  db.exec(`CREATE TABLE IF NOT EXISTS type_document (
    id INTEGER PRIMARY KEY AUTOINCREMENT, lib_type TEXT NOT NULL)`);

  db.exec(`CREATE TABLE IF NOT EXISTS document (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_doc TEXT NOT NULL, chemin TEXT,
    is_global INTEGER NOT NULL DEFAULT 0, date_creation TEXT DEFAULT (date('now')),
    id_phase INTEGER REFERENCES phase(id), commentaire TEXT, id_version INTEGER,
    id_projet INTEGER REFERENCES projet(id), id_type INTEGER REFERENCES type_document(id),
    statut TEXT DEFAULT 'actif', id_utilisateur INTEGER REFERENCES utilisateur(id))`);

  db.exec(`CREATE TABLE IF NOT EXISTS version (
    id INTEGER PRIMARY KEY AUTOINCREMENT, numero_version INTEGER NOT NULL DEFAULT 1,
    date_modification TEXT DEFAULT (date('now')), fichier_path TEXT, commentaire TEXT,
    id_document INTEGER REFERENCES document(id) ON DELETE CASCADE)`);

  db.exec(`CREATE TABLE IF NOT EXISTS tag (
    id INTEGER PRIMARY KEY AUTOINCREMENT, lib_tag TEXT NOT NULL, description TEXT)`);

  db.exec(`CREATE TABLE IF NOT EXISTS document_tag (
    id_document INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
    id_tag INTEGER NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
    PRIMARY KEY (id_document, id_tag))`);

  db.exec(`CREATE TABLE IF NOT EXISTS historique (
    id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL,
    date_action TEXT DEFAULT (date('now')), id_utilisateur INTEGER REFERENCES utilisateur(id),
    entite_type TEXT, entite_id INTEGER, commentaire TEXT)`);

  db.exec(`CREATE TABLE IF NOT EXISTS block (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_block TEXT NOT NULL, surface REAL,
    nature_structure TEXT, situation TEXT, date_transmission TEXT,
    id_projet INTEGER REFERENCES projet(id),
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`);

  db.exec(`CREATE TABLE IF NOT EXISTS block_lot (
    id_lot INTEGER NOT NULL REFERENCES lot(id) ON DELETE CASCADE,
    id_block INTEGER NOT NULL REFERENCES block(id) ON DELETE CASCADE,
    PRIMARY KEY (id_lot, id_block))`);

  db.exec(`CREATE TABLE IF NOT EXISTS zone (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nom_zone TEXT NOT NULL,
    id_block INTEGER REFERENCES block(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`);

  db.exec(`CREATE TABLE IF NOT EXISTS type_phase (
    id INTEGER PRIMARY KEY AUTOINCREMENT, lib_type_phase TEXT NOT NULL,
    id_phase INTEGER REFERENCES phase(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`);

  logger.info("SQLite schema initialized successfully");
}

async function initPostgresSchema() {
  logger.info("Initializing PostgreSQL schema...");

  await query(`CREATE TABLE IF NOT EXISTS departement (id SERIAL PRIMARY KEY, nom TEXT NOT NULL)`);
  await query(`CREATE TABLE IF NOT EXISTS region (id SERIAL PRIMARY KEY, nom_region VARCHAR(255) NOT NULL)`);
  await query(`CREATE TABLE IF NOT EXISTS cmd (id SERIAL PRIMARY KEY, nom_cmd VARCHAR(255) NOT NULL, id_region INTEGER REFERENCES region(id))`);
  await query(`CREATE TABLE IF NOT EXISTS utilisateur (
    id SERIAL PRIMARY KEY, nom TEXT NOT NULL, prenom TEXT NOT NULL,
    messager VARCHAR(255) NOT NULL UNIQUE, mot_pass VARCHAR(255) NOT NULL,
    role VARCHAR(255) NOT NULL DEFAULT 'chef_projet', telephone_professional VARCHAR(30),
    telephone_personnel VARCHAR(30), grade TEXT NOT NULL DEFAULT '',
    adresse VARCHAR(255) NOT NULL DEFAULT '', is_chef_project BOOLEAN NOT NULL DEFAULT false,
    id_departement INTEGER REFERENCES departement(id))`);
  await query(`CREATE TABLE IF NOT EXISTS bet (
    id SERIAL PRIMARY KEY, nom_bet VARCHAR(255) NOT NULL, adresse VARCHAR(255),
    telephone_fixe VARCHAR(30), nom_gerant TEXT, prenom_gerant TEXT, telephone_bet VARCHAR(30),
    date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await query(`CREATE TABLE IF NOT EXISTS unite (id SERIAL PRIMARY KEY, nom_unite TEXT NOT NULL, id_cmd INTEGER REFERENCES cmd(id))`);
  await query(`CREATE TABLE IF NOT EXISTS projet (
    id SERIAL PRIMARY KEY, numero VARCHAR(255), id_unite INTEGER REFERENCES unite(id),
    pa VARCHAR(255), numero_op VARCHAR(255), montant_delegue DOUBLE PRECISION DEFAULT 0,
    montant_engagement DOUBLE PRECISION DEFAULT 0, montant_paiement DOUBLE PRECISION DEFAULT 0,
    programme TEXT, programme_a_realiser TEXT, stade VARCHAR(255), situation_objectif VARCHAR(255),
    contrainte VARCHAR(255), codification_cc VARCHAR(255), id_bet INTEGER REFERENCES bet(id),
    delais INTEGER, debut_etude TIMESTAMP, fin_etude TIMESTAMP, essais VARCHAR(255),
    fin_prev TIMESTAMP, observation TEXT, interne TEXT, priorite VARCHAR(255), type VARCHAR(255),
    reference_priorite VARCHAR(255), date_achevement TIMESTAMP, chef_projet INTEGER REFERENCES utilisateur(id),
    date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await query(`CREATE TABLE IF NOT EXISTS lot (
    id SERIAL PRIMARY KEY, nom_lot TEXT NOT NULL, id_user INTEGER REFERENCES utilisateur(id),
    id_departement INTEGER REFERENCES departement(id), id_projet INTEGER REFERENCES projet(id),
    date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await query(`CREATE TABLE IF NOT EXISTS phase (
    id SERIAL PRIMARY KEY, nome_phase TEXT NOT NULL, date_debut DATE, date_fin DATE,
    id_user INTEGER REFERENCES utilisateur(id), id_lot INTEGER REFERENCES lot(id),
    date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await query(`CREATE TABLE IF NOT EXISTS type_document (id SERIAL PRIMARY KEY, lib_type VARCHAR(255) NOT NULL)`);
  await query(`CREATE TABLE IF NOT EXISTS version (
    id SERIAL PRIMARY KEY, numero_version INTEGER NOT NULL DEFAULT 1,
    date_modification DATE DEFAULT CURRENT_DATE, fichier_path VARCHAR(255), commentaire TEXT, id_document INTEGER)`);
  await query(`CREATE TABLE IF NOT EXISTS document (
    id SERIAL PRIMARY KEY, nom_doc TEXT NOT NULL, chemin VARCHAR(255),
    is_global BOOLEAN NOT NULL DEFAULT false, date_creation DATE DEFAULT CURRENT_DATE,
    id_phase INTEGER REFERENCES phase(id), commentaire TEXT, id_version INTEGER REFERENCES version(id),
    id_projet INTEGER REFERENCES projet(id), id_type INTEGER REFERENCES type_document(id),
    statut VARCHAR(50) DEFAULT 'actif', id_utilisateur INTEGER REFERENCES utilisateur(id))`);
  await query(`ALTER TABLE version ADD COLUMN IF NOT EXISTS id_document INTEGER REFERENCES document(id) ON DELETE CASCADE`).catch(() => {});
  await query(`CREATE TABLE IF NOT EXISTS tag (id SERIAL PRIMARY KEY, lib_tag VARCHAR(255) NOT NULL, description TEXT)`);
  await query(`CREATE TABLE IF NOT EXISTS document_tag (
    id_document INTEGER NOT NULL, id_tag INTEGER NOT NULL, PRIMARY KEY (id_document, id_tag))`);
  await query(`CREATE TABLE IF NOT EXISTS historique (
    id SERIAL PRIMARY KEY, action VARCHAR(255) NOT NULL, date_action DATE DEFAULT CURRENT_DATE,
    id_utilisateur INTEGER REFERENCES utilisateur(id), entite_type VARCHAR(255), entite_id INTEGER, commentaire TEXT)`);
  await query(`CREATE TABLE IF NOT EXISTS block (
    id SERIAL PRIMARY KEY, nom_block TEXT NOT NULL, surface DOUBLE PRECISION, nature_structure VARCHAR(255),
    situation TEXT, date_transmission TIMESTAMP, id_projet INTEGER REFERENCES projet(id),
    created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW())`);
  await query(`CREATE TABLE IF NOT EXISTS block_lot (
    id_lot INTEGER NOT NULL REFERENCES lot(id) ON DELETE CASCADE,
    id_block INTEGER NOT NULL REFERENCES block(id) ON DELETE CASCADE, PRIMARY KEY (id_lot, id_block))`);
  await query(`CREATE TABLE IF NOT EXISTS zone (
    id SERIAL PRIMARY KEY, nom_zone TEXT NOT NULL, id_block INTEGER REFERENCES block(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW())`);
  await query(`CREATE TABLE IF NOT EXISTS type_phase (
    id SERIAL PRIMARY KEY, lib_type_phase VARCHAR(255) NOT NULL,
    id_phase INTEGER REFERENCES phase(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW())`);

  logger.info("PostgreSQL schema initialized successfully");
}
