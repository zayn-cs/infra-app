import { Router, type IRouter } from "express";
import { query } from "../lib/db";
import { requireAuth, requireRole, logHistorique, ADMIN_ROLES, MANAGER_ROLES } from "../lib/auth";

const router: IRouter = Router();

router.get("/types", requireAuth, async (req, res): Promise<void> => {
  const result = await query(`SELECT id, lib_type FROM type_document ORDER BY lib_type`);
  res.json(result.rows);
});

router.post("/types", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { lib_type } = req.body;
  if (!lib_type) {
    res.status(400).json({ error: "lib_type requis" });
    return;
  }
  const result = await query(
    `INSERT INTO type_document (lib_type) VALUES ($1) RETURNING id, lib_type`,
    [lib_type]
  );
  res.status(201).json(result.rows[0]);
});

router.patch("/types/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const { lib_type } = req.body;
  if (!lib_type) {
    res.status(400).json({ error: "lib_type requis" });
    return;
  }
  const result = await query(
    `UPDATE type_document SET lib_type = $1 WHERE id = $2 RETURNING id, lib_type`,
    [lib_type, id]
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: "Type non trouvé" });
    return;
  }
  res.json(result.rows[0]);
});

router.delete("/types/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const result = await query(`DELETE FROM type_document WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: "Type non trouvé" });
    return;
  }
  res.sendStatus(204);
});

router.get("/bet", requireAuth, async (req, res): Promise<void> => {
  const result = await query(
    `SELECT id, nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet
     FROM bet ORDER BY nom_bet`
  );
  res.json(result.rows);
});

router.post("/bet", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet } = req.body;
  if (!nom_bet) {
    res.status(400).json({ error: "nom_bet requis" });
    return;
  }
  const result = await query(
    `INSERT INTO bet (nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet`,
    [nom_bet, adresse || null, telephone_fixe || null, nom_gerant || null, prenom_gerant || null, telephone_bet || null]
  );

  await logHistorique(
    query as Parameters<typeof logHistorique>[0],
    "CREATION",
    req.session.user?.id ?? null,
    "bet",
    result.rows[0].id as number,
    `Création du BET: ${nom_bet}`
  );

  res.status(201).json(result.rows[0]);
});

router.patch("/bet/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const { nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet } = req.body;
  const result = await query(
    `UPDATE bet SET
      nom_bet = COALESCE($1, nom_bet),
      adresse = COALESCE($2, adresse),
      telephone_fixe = COALESCE($3, telephone_fixe),
      nom_gerant = COALESCE($4, nom_gerant),
      prenom_gerant = COALESCE($5, prenom_gerant),
      telephone_bet = COALESCE($6, telephone_bet)
     WHERE id = $7
     RETURNING id, nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet`,
    [nom_bet, adresse, telephone_fixe, nom_gerant, prenom_gerant, telephone_bet, id]
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: "BET non trouvé" });
    return;
  }

  await logHistorique(
    query as Parameters<typeof logHistorique>[0],
    "MODIFICATION",
    req.session.user?.id ?? null,
    "bet",
    id,
    `Modification du BET id=${id}`
  );

  res.json(result.rows[0]);
});

router.delete("/bet/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const result = await query(`DELETE FROM bet WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: "BET non trouvé" });
    return;
  }

  await logHistorique(
    query as Parameters<typeof logHistorique>[0],
    "SUPPRESSION",
    req.session.user?.id ?? null,
    "bet",
    id,
    `Suppression du BET id=${id}`
  );

  res.sendStatus(204);
});

router.get("/unites", requireAuth, async (req, res): Promise<void> => {
  const result = await query(
    `SELECT u.id, u.nom_unite, u.id_cmd, c.nom_cmd, r.nom_region
     FROM unite u
     LEFT JOIN cmd c ON c.id = u.id_cmd
     LEFT JOIN region r ON r.id = c.id_region
     ORDER BY u.nom_unite`
  );
  res.json(result.rows);
});

router.post("/unites", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_unite, nom_cmd, nom_region } = req.body;
  if (!nom_unite) {
    res.status(400).json({ error: "nom_unite requis" });
    return;
  }

  try {
    let regionId = null;
    if (nom_region) {
      const r = await query(`SELECT id FROM region WHERE nom_region = $1`, [nom_region]);
      if (r.rows.length > 0) {
        regionId = r.rows[0].id;
      } else {
        const nr = await query(`INSERT INTO region (nom_region) VALUES ($1) RETURNING id`, [nom_region]);
        regionId = nr.rows[0].id;
      }
    }

    let cmdId = null;
    if (nom_cmd) {
      const c = await query(`SELECT id FROM cmd WHERE nom_cmd = $1 AND id_region IS NOT DISTINCT FROM $2`, [nom_cmd, regionId]);
      if (c.rows.length > 0) {
        cmdId = c.rows[0].id;
      } else {
        const nc = await query(`INSERT INTO cmd (nom_cmd, id_region) VALUES ($1, $2) RETURNING id`, [nom_cmd, regionId]);
        cmdId = nc.rows[0].id;
      }
    }

    const result = await query(
      `INSERT INTO unite (nom_unite, id_cmd) VALUES ($1, $2) RETURNING id, nom_unite, id_cmd`,
      [nom_unite, cmdId]
    );

    await logHistorique(
      query as Parameters<typeof logHistorique>[0],
      "CREATION",
      req.session.user?.id ?? null,
      "unite",
      result.rows[0].id as number,
      `Création de l'unité: ${nom_unite}`
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur" });
  }
});

router.patch("/unites/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const { nom_unite, nom_cmd, nom_region } = req.body;

  try {
    let cmdId = undefined;
    if (nom_cmd || nom_region) {
      // Find or create region
      let regionId = null;
      if (nom_region) {
        const r = await query(`SELECT id FROM region WHERE nom_region = $1`, [nom_region]);
        if (r.rows.length > 0) regionId = r.rows[0].id;
        else regionId = (await query(`INSERT INTO region (nom_region) VALUES ($1) RETURNING id`, [nom_region])).rows[0].id;
      }

      // Find or create cmd
      if (nom_cmd) {
        const c = await query(`SELECT id FROM cmd WHERE nom_cmd = $1 AND id_region IS NOT DISTINCT FROM $2`, [nom_cmd, regionId]);
        if (c.rows.length > 0) cmdId = c.rows[0].id;
        else cmdId = (await query(`INSERT INTO cmd (nom_cmd, id_region) VALUES ($1, $2) RETURNING id`, [nom_cmd, regionId])).rows[0].id;
      }
    }

    const result = await query(
      `UPDATE unite SET
        nom_unite = COALESCE($1, nom_unite),
        id_cmd = COALESCE($2, id_cmd)
       WHERE id = $3
       RETURNING id, nom_unite, id_cmd`,
      [nom_unite, cmdId, id]
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: "Unité non trouvée" });
      return;
    }

    await logHistorique(
      query as Parameters<typeof logHistorique>[0],
      "MODIFICATION",
      req.session.user?.id ?? null,
      "unite",
      id,
      `Modification de l'unité id=${id}`
    );

    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur" });
  }
});

router.delete("/unites/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  const result = await query(`DELETE FROM unite WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: "Unité non trouvée" });
    return;
  }

  await logHistorique(
    query as Parameters<typeof logHistorique>[0],
    "SUPPRESSION",
    req.session.user?.id ?? null,
    "unite",
    id,
    `Suppression de l'unité id=${id}`
  );

  res.sendStatus(204);
});

router.get("/regions", requireAuth, async (req, res): Promise<void> => {
  const result = await query(`SELECT id, nom_region FROM region ORDER BY nom_region`);
  res.json(result.rows);
});

router.post("/regions", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_region } = req.body;
  if (!nom_region) { res.status(400).json({ error: "nom_region requis" }); return; }
  const result = await query(
    `INSERT INTO region (nom_region) VALUES ($1) RETURNING id, nom_region`,
    [nom_region]
  );
  await logHistorique(query as Parameters<typeof logHistorique>[0], "CREATION", req.session.user?.id ?? null, "region", result.rows[0].id as number, `Création région: ${nom_region}`);
  res.status(201).json(result.rows[0]);
});

router.patch("/regions/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { nom_region } = req.body;
  if (!nom_region) { res.status(400).json({ error: "nom_region requis" }); return; }
  const result = await query(`UPDATE region SET nom_region = $1 WHERE id = $2 RETURNING id, nom_region`, [nom_region, id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Région non trouvée" }); return; }
  res.json(result.rows[0]);
});

router.delete("/regions/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM region WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Région non trouvée" }); return; }
  res.sendStatus(204);
});

router.get("/cmds", requireAuth, async (req, res): Promise<void> => {
  const result = await query(
    `SELECT c.id, c.nom_cmd, c.id_region, r.nom_region FROM cmd c LEFT JOIN region r ON r.id = c.id_region ORDER BY c.nom_cmd`
  );
  res.json(result.rows);
});

router.post("/cmds", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_cmd, id_region } = req.body;
  if (!nom_cmd) { res.status(400).json({ error: "nom_cmd requis" }); return; }
  const result = await query(
    `INSERT INTO cmd (nom_cmd, id_region) VALUES ($1, $2) RETURNING id, nom_cmd, id_region`,
    [nom_cmd, id_region || null]
  );
  await logHistorique(query as Parameters<typeof logHistorique>[0], "CREATION", req.session.user?.id ?? null, "cmd", result.rows[0].id as number, `Création CMD: ${nom_cmd}`);
  res.status(201).json(result.rows[0]);
});

router.patch("/cmds/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { nom_cmd, id_region } = req.body;
  const result = await query(
    `UPDATE cmd SET nom_cmd = COALESCE($1, nom_cmd), id_region = COALESCE($2, id_region) WHERE id = $3 RETURNING id, nom_cmd, id_region`,
    [nom_cmd, id_region, id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "CMD non trouvée" }); return; }
  res.json(result.rows[0]);
});

router.delete("/cmds/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM cmd WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "CMD non trouvée" }); return; }
  res.sendStatus(204);
});

router.get("/tags", requireAuth, async (req, res): Promise<void> => {
  const result = await query(`SELECT id, lib_tag, description FROM tag ORDER BY lib_tag`);
  res.json(result.rows);
});

router.post("/tags", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { lib_tag, description } = req.body;
  if (!lib_tag) { res.status(400).json({ error: "lib_tag requis" }); return; }
  const result = await query(
    `INSERT INTO tag (lib_tag, description) VALUES ($1, $2) RETURNING id, lib_tag, description`,
    [lib_tag, description || null]
  );
  await logHistorique(query as Parameters<typeof logHistorique>[0], "CREATION", req.session.user?.id ?? null, "tag", result.rows[0].id as number, `Création tag: ${lib_tag}`);
  res.status(201).json(result.rows[0]);
});

router.patch("/tags/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { lib_tag, description } = req.body;
  const result = await query(
    `UPDATE tag SET lib_tag = COALESCE($1, lib_tag), description = COALESCE($2, description) WHERE id = $3 RETURNING id, lib_tag, description`,
    [lib_tag, description, id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "Tag non trouvé" }); return; }
  res.json(result.rows[0]);
});

router.delete("/tags/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM tag WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Tag non trouvé" }); return; }
  res.sendStatus(204);
});

router.get("/blocks", requireAuth, async (req, res): Promise<void> => {
  const { id_projet } = req.query;
  let sql = `SELECT b.id, b.nom_block, b.surface, b.nature_structure, b.situation, b.date_transmission, b.id_projet,
                    b.created_at, b.updated_at, p.numero as projet_numero
             FROM block b LEFT JOIN projet p ON p.id = b.id_projet`;
  const params: unknown[] = [];
  if (id_projet) { sql += ` WHERE b.id_projet = $1`; params.push(id_projet); }
  sql += ` ORDER BY b.nom_block`;
  const result = await query(sql, params);
  res.json(result.rows);
});

router.get("/blocks/:id", requireAuth, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(
    `SELECT b.id, b.nom_block, b.surface, b.nature_structure, b.situation, b.date_transmission, b.id_projet,
            b.created_at, b.updated_at, p.numero as projet_numero
     FROM block b LEFT JOIN projet p ON p.id = b.id_projet WHERE b.id = $1`,
    [id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "Block non trouvé" }); return; }
  const block = result.rows[0];
  const lots = await query(
    `SELECT l.id, l.nom_lot FROM block_lot bl JOIN lot l ON l.id = bl.id_lot WHERE bl.id_block = $1`,
    [id]
  );
  res.json({ ...block, lots: lots.rows });
});

router.post("/blocks", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_block, surface, nature_structure, situation, date_transmission, id_projet, lot_ids } = req.body;
  if (!nom_block) { res.status(400).json({ error: "nom_block requis" }); return; }
  const result = await query(
    `INSERT INTO block (nom_block, surface, nature_structure, situation, date_transmission, id_projet)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, nom_block, surface, nature_structure, situation, date_transmission, id_projet, created_at, updated_at`,
    [nom_block, surface || null, nature_structure || null, situation || null, date_transmission || null, id_projet || null]
  );
  const block = result.rows[0];
  if (Array.isArray(lot_ids) && lot_ids.length > 0) {
    for (const lid of lot_ids) {
      await query(`INSERT INTO block_lot (id_lot, id_block) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [lid, block.id]);
    }
  }
  await logHistorique(query as Parameters<typeof logHistorique>[0], "CREATION", req.session.user?.id ?? null, "block", block.id as number, `Création block: ${nom_block}`);
  res.status(201).json(block);
});

router.patch("/blocks/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { nom_block, surface, nature_structure, situation, date_transmission, id_projet, lot_ids } = req.body;
  const result = await query(
    `UPDATE block SET
      nom_block = COALESCE($1, nom_block),
      surface = COALESCE($2, surface),
      nature_structure = COALESCE($3, nature_structure),
      situation = COALESCE($4, situation),
      date_transmission = COALESCE($5, date_transmission),
      id_projet = COALESCE($6, id_projet),
      updated_at = NOW()
     WHERE id = $7
     RETURNING id, nom_block, surface, nature_structure, situation, date_transmission, id_projet, created_at, updated_at`,
    [nom_block, surface, nature_structure, situation, date_transmission, id_projet, id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "Block non trouvé" }); return; }
  if (Array.isArray(lot_ids)) {
    await query(`DELETE FROM block_lot WHERE id_block = $1`, [id]);
    for (const lid of lot_ids) {
      await query(`INSERT INTO block_lot (id_lot, id_block) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [lid, id]);
    }
  }
  await logHistorique(query as Parameters<typeof logHistorique>[0], "MODIFICATION", req.session.user?.id ?? null, "block", id, `Modification block id=${id}`);
  res.json(result.rows[0]);
});

router.delete("/blocks/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM block WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Block non trouvé" }); return; }
  await logHistorique(query as Parameters<typeof logHistorique>[0], "SUPPRESSION", req.session.user?.id ?? null, "block", id, `Suppression block id=${id}`);
  res.sendStatus(204);
});

router.get("/zones", requireAuth, async (req, res): Promise<void> => {
  const { id_block } = req.query;
  let sql = `SELECT z.id, z.nom_zone, z.id_block, z.created_at, z.updated_at, b.nom_block
             FROM zone z LEFT JOIN block b ON b.id = z.id_block`;
  const params: unknown[] = [];
  if (id_block) { sql += ` WHERE z.id_block = $1`; params.push(id_block); }
  sql += ` ORDER BY z.nom_zone`;
  const result = await query(sql, params);
  res.json(result.rows);
});

router.post("/zones", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { nom_zone, id_block } = req.body;
  if (!nom_zone) { res.status(400).json({ error: "nom_zone requis" }); return; }
  const result = await query(
    `INSERT INTO zone (nom_zone, id_block) VALUES ($1, $2) RETURNING id, nom_zone, id_block, created_at, updated_at`,
    [nom_zone, id_block || null]
  );
  await logHistorique(query as Parameters<typeof logHistorique>[0], "CREATION", req.session.user?.id ?? null, "zone", result.rows[0].id as number, `Création zone: ${nom_zone}`);
  res.status(201).json(result.rows[0]);
});

router.patch("/zones/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { nom_zone, id_block } = req.body;
  const result = await query(
    `UPDATE zone SET nom_zone = COALESCE($1, nom_zone), id_block = COALESCE($2, id_block), updated_at = NOW()
     WHERE id = $3 RETURNING id, nom_zone, id_block, created_at, updated_at`,
    [nom_zone, id_block, id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "Zone non trouvée" }); return; }
  res.json(result.rows[0]);
});

router.delete("/zones/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM zone WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Zone non trouvée" }); return; }
  res.sendStatus(204);
});

router.get("/type-phases", requireAuth, async (req, res): Promise<void> => {
  const result = await query(
    `SELECT tp.id, tp.lib_type_phase, tp.id_phase, tp.created_at, tp.updated_at, ph.nome_phase
     FROM type_phase tp LEFT JOIN phase ph ON ph.id = tp.id_phase ORDER BY tp.lib_type_phase`
  );
  res.json(result.rows);
});

router.post("/type-phases", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const { lib_type_phase, id_phase } = req.body;
  if (!lib_type_phase) { res.status(400).json({ error: "lib_type_phase requis" }); return; }
  const result = await query(
    `INSERT INTO type_phase (lib_type_phase, id_phase) VALUES ($1, $2) RETURNING id, lib_type_phase, id_phase, created_at, updated_at`,
    [lib_type_phase, id_phase || null]
  );
  res.status(201).json(result.rows[0]);
});

router.patch("/type-phases/:id", requireAuth, requireRole(...MANAGER_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { lib_type_phase, id_phase } = req.body;
  const result = await query(
    `UPDATE type_phase SET lib_type_phase = COALESCE($1, lib_type_phase), id_phase = COALESCE($2, id_phase), updated_at = NOW()
     WHERE id = $3 RETURNING id, lib_type_phase, id_phase, created_at, updated_at`,
    [lib_type_phase, id_phase, id]
  );
  if (result.rows.length === 0) { res.status(404).json({ error: "Type de phase non trouvé" }); return; }
  res.json(result.rows[0]);
});

router.delete("/type-phases/:id", requireAuth, requireRole(...ADMIN_ROLES), async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const result = await query(`DELETE FROM type_phase WHERE id = $1 RETURNING id`, [id]);
  if (result.rows.length === 0) { res.status(404).json({ error: "Type de phase non trouvé" }); return; }
  res.sendStatus(204);
});

router.get("/dashboard", requireAuth, async (req, res): Promise<void> => {
  const [totalProjets, totalDocuments, totalLots, enCours, archivesResult] = await Promise.all([
    query(`SELECT COUNT(*) as count FROM projet`),
    query(`SELECT COUNT(*) as count FROM document`),
    query(`SELECT COUNT(*) as count FROM lot`),
    query(`SELECT COUNT(*) as count FROM projet WHERE stade NOT IN ('acheve', 'termine', 'achevé', 'terminé') OR stade IS NULL`),
    query(`SELECT COUNT(*) as count FROM document WHERE statut = 'archivé'`),
  ]);

  const getCount = (res: any) => {
    if (!res || !res.rows || res.rows.length === 0) return 0;
    const firstRow = res.rows[0];
    const val = Object.values(firstRow)[0];
    return parseInt(String(val), 10) || 0;
  };

  res.json({
    total_projets: getCount(totalProjets),
    total_documents: getCount(totalDocuments),
    total_lots: getCount(totalLots),
    projets_en_cours: getCount(enCours),
    documents_archives: getCount(archivesResult),
  });
});

router.get("/dashboard/histogrammes", requireAuth, async (req, res): Promise<void> => {
  const getCumulativeStats = async (table: string) => {
    // 1. Get total projects created BEFORE the 10-day window
    const baselineResult = await query(
      `SELECT COUNT(*) as count FROM ${table} 
       WHERE date_creation < CURRENT_DATE - INTERVAL '10 days'`
    );
    const baseline = parseInt(String(Object.values(baselineResult.rows[0] || {c: 0})[0]), 10) || 0;

    // 2. Get activity for the last 10 days
    const dailyResult = await query(
      `SELECT COALESCE(date_creation::date, CURRENT_DATE) as jour, COUNT(*) as count
       FROM ${table}
       WHERE date_creation >= CURRENT_DATE - INTERVAL '10 days' OR date_creation IS NULL
       GROUP BY COALESCE(date_creation::date, CURRENT_DATE)
       ORDER BY jour ASC`
    );

    // 3. Create a full 10-day timeline
    const days = [];
    let currentTotal = baseline;
    const activityMap = new Map<string, number>();
    dailyResult.rows.forEach(r => {
      // Handle both Date objects (PG) and strings (SQLite)
      let dateStr = "";
      if (r.jour instanceof Date) {
        dateStr = r.jour.toISOString().split('T')[0];
      } else {
        dateStr = String(r.jour).split(' ')[0].split('T')[0];
      }
      activityMap.set(dateStr, parseInt(String(r.count), 10) || 0);
    });

    for (let i = 10; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const isoDate = d.toISOString().split('T')[0];
      
      const dailyCount = activityMap.get(isoDate) || 0;
      currentTotal += dailyCount;
      
      days.push({ jour: isoDate, total: currentTotal, daily: dailyCount });
    }

    return days;
  };

  const [projets, documents, lots] = await Promise.all([
    getCumulativeStats("projet"),
    getCumulativeStats("document"),
    getCumulativeStats("lot")
  ]);

  res.json({ projets, documents, lots });
});

router.get("/dashboard/activite", requireAuth, async (req, res): Promise<void> => {
  const { jours } = req.query;
  const nbJours = parseInt(jours as string || "30", 10);

  // SQLite compatible activity query
  const result = await query(
    `SELECT DATE(h.date_action) as date, COUNT(*) as count
     FROM historique h
     WHERE h.date_action >= datetime('now', '-$1 days')
     GROUP BY DATE(h.date_action)
     ORDER BY DATE(h.date_action) ASC`,
    [nbJours]
  );

  res.json(result.rows);
});

router.get("/dashboard/analyse", requireAuth, async (req, res): Promise<void> => {
  const [parStade, parPriorite, parTypeDoc, parAnnee] = await Promise.all([
    query(`SELECT COALESCE(stade, 'Non défini') as label, COUNT(*) as count FROM projet GROUP BY stade`),
    query(`SELECT COALESCE(priorite, 'Moyen') as label, COUNT(*) as count FROM projet GROUP BY priorite`),
    query(`SELECT td.lib_type as label, COUNT(*) as count FROM document d JOIN type_document td ON td.id = d.id_type GROUP BY td.lib_type`),
    query(`SELECT COALESCE(SUBSTRING(date_creation::text, 1, 4), '2024') as label, COUNT(*) as count FROM projet GROUP BY COALESCE(SUBSTRING(date_creation::text, 1, 4), '2024') ORDER BY label ASC`),
  ]);

  res.json({
    projets_par_stade: parStade.rows,
    projets_par_priorite: parPriorite.rows,
    documents_par_type: parTypeDoc.rows,
    projets_par_annee: parAnnee.rows,
  });
});

export default router;
