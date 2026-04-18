import bcrypt from "bcryptjs";
import { query } from "./db";
import { logger } from "./logger";

export async function seedDatabase() {
  const existing = await query(`SELECT COUNT(*) as count FROM utilisateur`);
  const count = parseInt((existing.rows[0] as Record<string, string>).count, 10);

  if (count > 0) {
    logger.info("Database already seeded, skipping");
    return;
  }

  logger.info("Seeding database with initial data...");

  const deptResult = await query(
    `INSERT INTO departement (nom) VALUES
     ('Génie Civil'), ('Hydraulique'), ('Electromécanique'), ('BTP'), ('Télécommunications')
     RETURNING id, nom`
  );

  const dept1 = (deptResult.rows[0] as Record<string, unknown>).id as number;
  const dept2 = (deptResult.rows[1] as Record<string, unknown>).id as number;
  const dept3 = (deptResult.rows[2] as Record<string, unknown>).id as number;

  const hashedAdmin = await bcrypt.hash("admin123", 10);
  const hashedCoord = await bcrypt.hash("coord123", 10);
  const hashedChefDept = await bcrypt.hash("chefdept123", 10);
  const hashedChefProj = await bcrypt.hash("chefproj123", 10);
  const hashedResponsable = await bcrypt.hash("resp123", 10);

  const usersResult = await query(
    `INSERT INTO utilisateur (nom, prenom, messager, mot_pass, role, grade, adresse, is_chef_project, id_departement)
     VALUES
     ($1, $2, $3, $4, $5, $6, $7, $8, $9),
     ($10, $11, $12, $13, $14, $15, $16, $17, $18),
     ($19, $20, $21, $22, $23, $24, $25, $26, $27),
     ($28, $29, $30, $31, $32, $33, $34, $35, $36),
     ($37, $38, $39, $40, $41, $42, $43, $44, $45)
     RETURNING id`,
    [
      "Administrateur", "Système", "admin", hashedAdmin, "admin", "Administrateur Système", "Siège", false, dept1,
      "Benali", "Karim", "kbenali", hashedCoord, "coordinateur", "Coordinateur Principal", "Alger Centre", false, dept1,
      "Meziane", "Fatima", "fmeziane", hashedChefDept, "chef_departement", "Ingénieur Principal", "Alger", false, dept2,
      "Hadj", "Ahmed", "ahadj", hashedChefProj, "chef_projet", "Ingénieur Civil", "Blida", true, dept3,
      "Saidi", "Nadia", "nsaidi", hashedResponsable, "responsable_lot", "Technicien Supérieur", "Tipaza", false, dept2,
    ]
  );

  const adminId = (usersResult.rows[0] as Record<string, unknown>).id as number;
  const chefProjId = (usersResult.rows[3] as Record<string, unknown>).id as number;

  await query(
    `INSERT INTO type_document (lib_type) VALUES
     ('Plan'), ('Rapport'), ('Étude'), ('Contrat'), ('Procès-verbal'), ('Note technique'), ('Attestation')
     ON CONFLICT DO NOTHING`
  );

  const betResult = await query(
    `INSERT INTO bet (nom_bet, adresse, nom_gerant, prenom_gerant, telephone_bet)
     VALUES ('Bureau Ingénierie Conseil', '12 Rue des Frères Bouderbala, Alger', 'Maameri', 'Rachid', '021-654321')
     RETURNING id`
  );
  const betId = (betResult.rows[0] as Record<string, unknown>).id as number;

  const projetResult = await query(
    `INSERT INTO projet (numero, pa, numero_op, programme, stade, priorite, type, montant_delegue, montant_engagement, montant_paiement, chef_projet, id_bet)
     VALUES
     ('PROJ-001', 'PA-2024-001', 'OP-2024-001', 'Construction route nationale RN12 - Tronçon 3', 'en_cours', 'haute', 'infrastructure', 150000000, 120000000, 60000000, $1, $2),
     ('PROJ-002', 'PA-2024-002', 'OP-2024-002', 'Réhabilitation réseau hydraulique zone nord', 'etude', 'moyenne', 'hydraulique', 80000000, 0, 0, $3, $4)
     RETURNING id`,
    [chefProjId, betId, chefProjId, betId]
  );

  const proj1Id = (projetResult.rows[0] as Record<string, unknown>).id as number;
  const proj2Id = (projetResult.rows[1] as Record<string, unknown>).id as number;

  const lotResult = await query(
    `INSERT INTO lot (nom_lot, id_projet, id_departement, id_user)
     VALUES
     ('Lot 1 - Terrassement', $1, $2, $3),
     ('Lot 2 - Revêtement', $4, $5, $6),
     ('Lot 1 - Réseaux principaux', $7, $8, $9)
     RETURNING id`,
    [proj1Id, dept1, chefProjId, proj1Id, dept1, chefProjId, proj2Id, dept2, chefProjId]
  );

  const lot1Id = (lotResult.rows[0] as Record<string, unknown>).id as number;
  const lot2Id = (lotResult.rows[1] as Record<string, unknown>).id as number;

  const phaseResult = await query(
    `INSERT INTO phase (nome_phase, date_debut, date_fin, id_lot, id_user)
     VALUES
     ('Étude préliminaire', '2024-01-15', '2024-03-31', $1, $2),
     ('Travaux de terrassement', '2024-04-01', '2024-09-30', $3, $4),
     ('Étude d''exécution', '2024-02-01', '2024-04-30', $5, $6)
     RETURNING id`,
    [lot1Id, chefProjId, lot1Id, chefProjId, lot2Id, chefProjId]
  );

  const phase1Id = (phaseResult.rows[0] as Record<string, unknown>).id as number;
  const phase2Id = (phaseResult.rows[1] as Record<string, unknown>).id as number;

  const typeResult = await query(`SELECT id FROM type_document WHERE lib_type = 'Rapport' LIMIT 1`);
  const typeId = (typeResult.rows[0] as Record<string, unknown>).id as number;

  await query(
    `INSERT INTO document (nom_doc, id_phase, id_projet, id_type, statut, commentaire, id_utilisateur, is_global)
     VALUES
     ('Rapport d''étude géotechnique', $1, $2, $3, 'actif', 'Rapport initial de reconnaissance du terrain', $4, false),
     ('Plan de terrassement v1', $5, $6, $7, 'actif', 'Plans d''exécution terrassement', $8, false),
     ('Note de calcul structures', null, $9, $10, 'actif', 'Document global du projet', $11, true)`,
    [phase1Id, proj1Id, typeId, adminId, phase2Id, proj1Id, typeId, adminId, proj1Id, typeId, adminId]
  );

  logger.info("Database seeded successfully.");
  logger.info("Users created:");
  logger.info("  admin / admin123 (role: admin)");
  logger.info("  kbenali / coord123 (role: coordinateur)");
  logger.info("  fmeziane / chefdept123 (role: chef_departement)");
  logger.info("  ahadj / chefproj123 (role: chef_projet)");
  logger.info("  nsaidi / resp123 (role: responsable_lot)");
  logger.info(`  Sample projects: ${proj1Id}, ${proj2Id}`);
}
