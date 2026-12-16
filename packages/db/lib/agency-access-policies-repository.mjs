/**
 * ============================================================================
 * Operza Agency Access Policies Repository — Canonical PostgreSQL Boundary
 * ============================================================================
 * Manages zero-trust access policies, team memberships, target validation,
 * transactional grants/exclusions/revocations, and durable audit records
 * strictly inside TenantTx (FORCE ROW LEVEL SECURITY).
 */

import { randomUUID } from 'node:crypto';

function mapPolicyRow(row) {
  if (!row) return null;
  const locationIds = Array.isArray(row.location_ids)
    ? row.location_ids
    : (typeof row.location_ids === 'string' ? JSON.parse(row.location_ids) : []);
  return {
    id: row.id,
    agencyId: row.agency_id,
    subjectType: row.subject_type,
    subjectId: row.subject_id || null,
    module: row.module,
    permission: row.permission,
    dataScope: row.data_scope,
    locationIds,
    effect: row.effect,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    grantedBy: row.granted_by,
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    revokedBy: row.revoked_by || null,
    reason: row.reason || '',
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null
  };
}

function assertAgencyTx(tx) {
  if (!tx || !tx.agencyId) {
    throw new Error('AgencyAccessPoliciesRepository requires an authenticated TenantTx with agencyId.');
  }
  return tx.agencyId;
}

async function bumpPolicyRevision(tx, agencyId) {
  await tx.query(
    `UPDATE agencies SET access_policy_revision = access_policy_revision + 1 WHERE id = $1`,
    [agencyId]
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function writePolicyAudit(tx, agencyId, actorId, action, metadata = {}) {
  const safeMeta = { ...metadata };
  delete safeMeta.password;
  delete safeMeta.token;
  delete safeMeta.secret;
  const actorUuid = actorId && UUID_RE.test(String(actorId)) ? String(actorId) : null;
  await tx.query(
    `INSERT INTO agency_audit_events (id, agency_id, actor_user_id, action, resource, details, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())`,
    [randomUUID(), agencyId, actorUuid, action, 'agency_access_policies', JSON.stringify(safeMeta)]
  );
}

export function createAgencyAccessPoliciesRepository() {
  return {
    async listAgencyPolicies(tx, { includeRevoked = true, includeExpired = true } = {}) {
      const agencyId = assertAgencyTx(tx);
      const filters = ['agency_id = $1'];
      if (!includeRevoked) filters.push('revoked_at IS NULL');
      if (!includeExpired) filters.push('(expires_at IS NULL OR expires_at > now())');
      const res = await tx.query(
        `SELECT * FROM agency_access_policies WHERE ${filters.join(' AND ')} ORDER BY created_at DESC`,
        [agencyId]
      );
      return (res.rows || []).map(mapPolicyRow);
    },

    async findPolicyById(tx, policyId) {
      const agencyId = assertAgencyTx(tx);
      if (!policyId) return null;
      const res = await tx.query(
        `SELECT * FROM agency_access_policies WHERE agency_id = $1 AND id = $2`,
        [agencyId, policyId]
      );
      return mapPolicyRow(res.rows?.[0]);
    },

    async createPolicy(tx, input = {}) {
      const agencyId = assertAgencyTx(tx);
      const id = input.id || randomUUID();
      const subjectType = input.subjectType;
      const subjectId = input.subjectId || null;
      const mod = String(input.module || 'crm').toLowerCase();
      const permission = String(input.permission || '');
      const dataScope = input.dataScope || 'own';
      const locationIds = Array.isArray(input.locationIds) ? input.locationIds : [];
      const effect = input.effect || 'allow';
      const expiresAt = input.expiresAt || null;
      const grantedBy = String(input.grantedBy || tx.actorId || 'system');
      const reason = String(input.reason || '').slice(0, 200);

      // Transaction-safe upsert on active unique key to prevent duplicate concurrent grants
      const res = await tx.query(
        `INSERT INTO agency_access_policies (
          id, agency_id, subject_type, subject_id, module, permission, data_scope,
          location_ids, effect, expires_at, granted_by, reason, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, now(), now())
        ON CONFLICT (agency_id, subject_type, COALESCE(subject_id, ''), module, permission, effect)
        WHERE revoked_at IS NULL
        DO UPDATE SET
          data_scope = EXCLUDED.data_scope,
          location_ids = EXCLUDED.location_ids,
          expires_at = EXCLUDED.expires_at,
          granted_by = EXCLUDED.granted_by,
          reason = EXCLUDED.reason,
          updated_at = now()
        RETURNING *`,
        [
          id,
          agencyId,
          subjectType,
          subjectId,
          mod,
          permission,
          dataScope,
          JSON.stringify(locationIds),
          effect,
          expiresAt,
          grantedBy,
          reason
        ]
      );
      return mapPolicyRow(res.rows?.[0]);
    },

    async createGrantsTransactional(tx, { grants = [], actorId } = {}) {
      const agencyId = assertAgencyTx(tx);
      const created = [];
      for (const g of grants) {
        const row = await this.createPolicy(tx, { ...g, effect: 'allow', grantedBy: actorId });
        created.push(row);
      }
      await bumpPolicyRevision(tx, agencyId);
      await writePolicyAudit(tx, agencyId, actorId, 'agency.access_policy.granted', {
        count: created.length,
        policyIds: created.map(c => c.id),
        module: created[0]?.module || null,
        permission: created[0]?.permission || null,
        dataScope: created[0]?.dataScope || null
      });
      return created;
    },

    async createExclusionsTransactional(tx, { exclusions = [], actorId } = {}) {
      const agencyId = assertAgencyTx(tx);
      const created = [];
      for (const ex of exclusions) {
        const row = await this.createPolicy(tx, {
          ...ex,
          subjectType: 'exclusion',
          dataScope: 'none',
          effect: 'deny',
          locationIds: Array.isArray(ex.locationIds) ? ex.locationIds : [],
          expiresAt: ex.expiresAt || null,
          grantedBy: actorId
        });
        created.push(row);
      }
      await bumpPolicyRevision(tx, agencyId);
      await writePolicyAudit(tx, agencyId, actorId, 'agency.access_policy.excluded', {
        count: created.length,
        userIds: created.map(c => c.subjectId),
        module: created[0]?.module || null,
        permission: created[0]?.permission || null
      });
      return created;
    },

    async revokePolicy(tx, policyId, revokedBy) {
      const agencyId = assertAgencyTx(tx);
      const res = await tx.query(
        `UPDATE agency_access_policies
         SET revoked_at = now(), revoked_by = $3, updated_at = now()
         WHERE agency_id = $1 AND id = $2 AND revoked_at IS NULL
         RETURNING *`,
        [agencyId, policyId, String(revokedBy || 'system')]
      );
      if (res.rowCount > 0) await bumpPolicyRevision(tx, agencyId);
      return mapPolicyRow(res.rows?.[0] || null);
    },

    async revokePolicies(tx, policyIds = [], revokedBy) {
      const agencyId = assertAgencyTx(tx);
      if (!Array.isArray(policyIds) || policyIds.length === 0) return [];
      const res = await tx.query(
        `UPDATE agency_access_policies
         SET revoked_at = now(), revoked_by = $3, updated_at = now()
         WHERE agency_id = $1 AND id = ANY($2::uuid[]) AND revoked_at IS NULL
         RETURNING *`,
        [agencyId, policyIds, String(revokedBy || 'system')]
      );
      if (res.rowCount > 0) await bumpPolicyRevision(tx, agencyId);
      return (res.rows || []).map(mapPolicyRow);
    },

    async revokeAllForUser(tx, userId, revokedBy) {
      const agencyId = assertAgencyTx(tx);
      if (!userId) return [];
      const res = await tx.query(
        `UPDATE agency_access_policies
         SET revoked_at = now(), revoked_by = $3, updated_at = now()
         WHERE agency_id = $1 AND subject_id = $2 AND revoked_at IS NULL
         RETURNING *`,
        [agencyId, String(userId), String(revokedBy || 'system')]
      );
      if (res.rowCount > 0) await bumpPolicyRevision(tx, agencyId);
      return (res.rows || []).map(mapPolicyRow);
    },

    async revokeModuleGrants(tx, mod, revokedBy) {
      const agencyId = assertAgencyTx(tx);
      if (!mod) return [];
      const res = await tx.query(
        `UPDATE agency_access_policies
         SET revoked_at = now(), revoked_by = $3, updated_at = now()
         WHERE agency_id = $1 AND module = $2 AND revoked_at IS NULL
         RETURNING *`,
        [agencyId, String(mod).toLowerCase(), String(revokedBy || 'system')]
      );
      if (res.rowCount > 0) await bumpPolicyRevision(tx, agencyId);
      return (res.rows || []).map(mapPolicyRow);
    },

    async revokeLocationAccess(tx, locationId, revokedBy) {
      const agencyId = assertAgencyTx(tx);
      if (!locationId) return [];
      const res = await tx.query(
        `UPDATE agency_access_policies
         SET revoked_at = now(), revoked_by = $3, updated_at = now()
         WHERE agency_id = $1 AND revoked_at IS NULL
           AND location_ids @> $2::jsonb
           AND jsonb_array_length(location_ids) = 1
         RETURNING *`,
        [agencyId, JSON.stringify([locationId]), String(revokedBy || 'system')]
      );
      if (res.rowCount > 0) await bumpPolicyRevision(tx, agencyId);
      return (res.rows || []).map(mapPolicyRow);
    },

    async revokeTransactional(tx, { policyIds = [], userIds = [], module = null, locationId = null, offboardUserId = null, actorId } = {}) {
      const agencyId = assertAgencyTx(tx);
      let revoked = [];
      if (Array.isArray(policyIds) && policyIds.length > 0) {
        revoked.push(...await this.revokePolicies(tx, policyIds, actorId));
      }
      if (Array.isArray(userIds) && userIds.length > 0) {
        for (const uid of userIds) {
          revoked.push(...await this.revokeAllForUser(tx, uid, actorId));
        }
      }
      if (module) {
        revoked.push(...await this.revokeModuleGrants(tx, module, actorId));
      }
      if (locationId) {
        revoked.push(...await this.revokeLocationAccess(tx, locationId, actorId));
      }
      if (offboardUserId) {
        await tx.query(
          `UPDATE agency_memberships
           SET status = 'inactive', updated_at = now()
           WHERE agency_id = $1 AND user_id = $2`,
          [agencyId, offboardUserId]
        );
        await tx.query(
          `UPDATE auth_sessions
           SET revoked_at = now()
           WHERE user_id = $1 AND (agency_id IS NULL OR agency_id = $2) AND revoked_at IS NULL`,
          [offboardUserId, agencyId]
        );
        revoked.push(...await this.revokeAllForUser(tx, offboardUserId, actorId));
      }
      await writePolicyAudit(tx, agencyId, actorId, 'agency.access_policy.revoked', {
        revokedCount: revoked.length,
        offboardUserId: offboardUserId || null,
        module: module || null,
        locationId: locationId || null
      });
      return revoked;
    },

    async findEffectivePoliciesForActor(tx, { userId, teamIds = [], module = null } = {}) {
      const agencyId = assertAgencyTx(tx);
      const filters = [
        'agency_id = $1',
        'revoked_at IS NULL',
        '(expires_at IS NULL OR expires_at > now())'
      ];
      const params = [agencyId];
      if (module) {
        params.push(String(module).toLowerCase());
        filters.push(`(module = '*' OR module = $${params.length})`);
      }
      const subjectClauses = ["subject_type = 'all_active_users'"];
      if (userId) {
        params.push(String(userId));
        subjectClauses.push(`(subject_type IN ('user', 'exclusion') AND subject_id = $${params.length})`);
      }
      if (Array.isArray(teamIds) && teamIds.length > 0) {
        params.push(teamIds.map(String));
        subjectClauses.push(`(subject_type = 'team' AND subject_id = ANY($${params.length}::text[]))`);
      }
      filters.push(`(${subjectClauses.join(' OR ')})`);

      const res = await tx.query(
        `SELECT * FROM agency_access_policies WHERE ${filters.join(' AND ')} ORDER BY created_at ASC`,
        params
      );
      return (res.rows || []).map(mapPolicyRow);
    },

    async listActiveTeamIdsForUser(tx, userId) {
      const agencyId = assertAgencyTx(tx);
      if (!userId) return [];
      const res = await tx.query(
        `SELECT atm.team_id
         FROM agency_team_members atm
         JOIN agency_teams at ON at.id = atm.team_id AND at.agency_id = atm.agency_id
         WHERE atm.agency_id = $1 AND atm.user_id = $2`,
        [agencyId, userId]
      );
      return (res.rows || []).map(r => r.team_id);
    },

    async validateAgencyLocations(tx, locationIds = []) {
      const agencyId = assertAgencyTx(tx);
      if (!Array.isArray(locationIds) || locationIds.length === 0) return [];
      const uniqueIds = Array.from(new Set(locationIds.map(String)));
      const res = await tx.query(
        `SELECT id FROM locations WHERE agency_id = $1 AND id = ANY($2::uuid[])`,
        [agencyId, uniqueIds]
      );
      const found = new Set((res.rows || []).map(r => r.id));
      const invalid = uniqueIds.filter(id => !found.has(id));
      return { valid: invalid.length === 0, invalidIds: invalid, validIds: Array.from(found) };
    },

    async validateAgencyTeams(tx, teamIds = []) {
      const agencyId = assertAgencyTx(tx);
      if (!Array.isArray(teamIds) || teamIds.length === 0) return { valid: true, invalidIds: [], validIds: [] };
      const uniqueIds = Array.from(new Set(teamIds.map(String)));
      const res = await tx.query(
        `SELECT id FROM agency_teams WHERE agency_id = $1 AND id = ANY($2::uuid[])`,
        [agencyId, uniqueIds]
      );
      const found = new Set((res.rows || []).map(r => r.id));
      const invalid = uniqueIds.filter(id => !found.has(id));
      return { valid: invalid.length === 0, invalidIds: invalid, validIds: Array.from(found) };
    },

    async listAgencyMembersWithUsers(tx) {
      const agencyId = assertAgencyTx(tx);
      const res = await tx.query(
        `SELECT m.user_id, m.role, m.status AS membership_status,
                COALESCE(
                  (SELECT array_agg(ulm.location_id)
                   FROM user_location_memberships ulm
                   WHERE ulm.agency_id = m.agency_id AND ulm.user_id = m.user_id AND ulm.status = 'active'),
                  '{}'
                ) AS location_ids,
                u.name, u.email, u.status AS user_status
         FROM agency_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.agency_id = $1
         ORDER BY m.created_at ASC`,
        [agencyId]
      );
      return (res.rows || []).map(r => ({
        id: r.user_id,
        userId: r.user_id,
        name: r.name || r.user_id,
        email: r.email || '',
        role: r.role,
        membershipStatus: r.membership_status || 'active',
        status: r.user_status || 'active',
        locationIds: Array.isArray(r.location_ids) ? r.location_ids : []
      }));
    },

    async getPolicyHistory(tx, { limit = 100 } = {}) {
      const agencyId = assertAgencyTx(tx);
      const res = await tx.query(
        `SELECT * FROM agency_access_policies
         WHERE agency_id = $1
         ORDER BY updated_at DESC, created_at DESC
         LIMIT $2`,
        [agencyId, Math.min(500, Math.max(1, Number(limit) || 100))]
      );
      return (res.rows || []).map(mapPolicyRow);
    }
  };
}

export function isStagingOrProdEnv(env = process.env) {
  const mode = String(env.NODE_ENV || '').toLowerCase();
  return mode === 'production' || mode === 'staging';
}

export async function resolveActorPolicyContext({
  pgPool,
  runInTenantTx,
  state,
  agencyId,
  locationId = null,
  actorId,
  module = null
}) {
  if (!agencyId) {
    return { policies: [], teamIds: [] };
  }
  if (pgPool && runInTenantTx) {
    const repo = createAgencyAccessPoliciesRepository();
    return runInTenantTx(pgPool, { agencyId, locationId, actorId: actorId || 'system' }, async (tx) => {
      const teamIds = actorId ? await repo.listActiveTeamIdsForUser(tx, actorId) : [];
      const policies = await repo.findEffectivePoliciesForActor(tx, { userId: actorId, teamIds, module });
      return { policies, teamIds };
    });
  }
  if (isStagingOrProdEnv()) {
    const err = new Error('PostgreSQL pgPool is required for zero-trust access policy resolution in staging/production');
    err.code = 'POLICY_PERSISTENCE_REQUIRED';
    throw err;
  }
  const policies = (state?.accessPolicies || []).filter(p => p.agencyId === agencyId);
  const teamIds = (state?.agencyTeamMembers || [])
    .filter(m => m.agencyId === agencyId && m.userId === actorId)
    .map(m => m.teamId);
  return { policies, teamIds };
}
