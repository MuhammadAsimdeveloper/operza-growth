/**
 * ============================================================================
 * Operza Agency Workspace, Team Management & Access Governance 2.0 Router
 * ============================================================================
 */

import { randomUUID } from 'node:crypto';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createAgencyGovernanceRepository } from '../../../packages/db/lib/agency-governance-repository.mjs';
import {
  createAgencyAccessPoliciesRepository,
  isStagingOrProdEnv
} from '../../../packages/db/lib/agency-access-policies-repository.mjs';
import {
  BUILTIN_ROLE_TEMPLATES,
  PERMISSION_CATALOG,
  ALL_PERMISSIONS,
  computeOnboardingProgress,
  getPermissionsForRole
} from '../../../packages/platform-core/src/agency-governance-2-0.mjs';
import {
  ACCESS_SCOPES,
  canRoleGrantPolicy,
  evaluateDataAccess,
  isPlatformAdminActor
} from '../../../packages/platform-core/src/security/route-authz.mjs';

const govRepo = createAgencyGovernanceRepository();
const policiesRepo = createAgencyAccessPoliciesRepository();

function getCallerRole(actor) {
  return String(actor?.membership?.role || actor?.user?.role || 'member').toLowerCase();
}

function getCallerPermissions(actor) {
  if (actor?.apiKey) return actor.scopes || [];
  return getPermissionsForRole(getCallerRole(actor));
}

function requireAdminOrPerm(actor, perm) {
  const role = getCallerRole(actor);
  if (role === 'owner' || role === 'admin') return true;
  const perms = getCallerPermissions(actor);
  return perms.includes('*') || perms.includes('all') || perms.includes(perm);
}

export async function handleAgency2Routes(req, res, ctx) {
  const {
    method,
    pathname,
    url,
    readBody,
    sendJson,
    state,
    saveState,
    auditLog,
    actor,
    agency,
    activeLocation,
    pgPool
  } = ctx;

  if (!pathname.startsWith('/api/agency/v2')) return false;

  if (!agency || !activeLocation) {
    sendJson(res, 401, { error: 'Authenticated agency context required', code: 'TENANT_CONTEXT_REQUIRED' });
    return true;
  }

  const subPath = pathname.replace(/^\/api\/agency\/v2/, '');
  const queryUrl = url || new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
  const actorId = actor?.user?.id || actor?.keyId || 'system';
  const callerRole = getCallerRole(actor);
  const callerPermissions = getCallerPermissions(actor);
  const tenantCtx = { agencyId: agency.id, locationId: activeLocation.id, actorId };

  // 1. Agency Workspace Profile
  if (subPath === '/workspace') {
    if (method === 'GET') {
      if (pgPool) {
        const ws = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.getAgencyWorkspace(tx));
        sendJson(res, 200, { workspace: ws });
        return true;
      }
      sendJson(res, 200, {
        workspace: {
          id: agency.id,
          name: agency.name,
          slug: agency.slug || 'main-workspace',
          status: agency.status || 'active',
          email: agency.email || '',
          phone: agency.phone || '',
          website: agency.website || '',
          category: agency.category || '',
          country: agency.country || 'US',
          defaultLanguage: agency.defaultLanguage || 'en',
          defaultTimezone: agency.timezone || agency.defaultTimezone || 'UTC',
          defaultCurrency: agency.currency || agency.defaultCurrency || 'USD',
          createdAt: agency.createdAt || new Date().toISOString()
        }
      });
      return true;
    }

    if (method === 'PUT') {
      if (!requireAdminOrPerm(actor, 'agency:settings:write')) {
        sendJson(res, 403, { error: 'Insufficient permissions to update agency workspace settings', code: 'FORBIDDEN' });
        return true;
      }
      const body = await readBody(req);
      if (pgPool) {
        try {
          const ws = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.updateAgencyWorkspace(tx, body || {}));
          auditLog?.('agency.workspace.updated', actor, { agencyId: agency.id });
          sendJson(res, 200, { workspace: ws });
        } catch (err) {
          sendJson(res, err.status || 400, { error: err.message, code: err.code || 'WORKSPACE_UPDATE_FAILED' });
        }
        return true;
      }
      Object.assign(agency, {
        name: body?.name?.trim() || agency.name,
        email: body?.email?.trim() ?? agency.email,
        phone: body?.phone?.trim() ?? agency.phone,
        website: body?.website?.trim() ?? agency.website,
        category: body?.category?.trim() ?? agency.category,
        country: body?.country?.trim() ?? agency.country,
        defaultLanguage: body?.defaultLanguage?.trim() ?? agency.defaultLanguage,
        timezone: body?.defaultTimezone?.trim() ?? agency.timezone,
        currency: body?.defaultCurrency?.trim() ?? agency.currency
      });
      await saveState?.();
      auditLog?.('agency.workspace.updated', actor, { agencyId: agency.id });
      sendJson(res, 200, { workspace: agency });
      return true;
    }
  }

  // 2. Multi-Location Management
  if (subPath === '/locations') {
    if (method === 'GET') {
      const locations = pgPool
        ? await runInTenantTx(pgPool, tenantCtx, tx => govRepo.listLocations(tx))
        : (state.locations || []).filter(l => l.agencyId === agency.id);
      sendJson(res, 200, { locations });
      return true;
    }
    if (method === 'POST') {
      if (!requireAdminOrPerm(actor, 'agency:locations:manage')) {
        sendJson(res, 403, { error: 'Insufficient permissions to create locations', code: 'FORBIDDEN' });
        return true;
      }
      const body = await readBody(req);
      if (pgPool) {
        try {
          const loc = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.createLocation(tx, body || {}));
          auditLog?.('agency.location.created', actor, { locationId: loc.id, name: loc.name });
          sendJson(res, 201, { location: loc });
        } catch (err) {
          sendJson(res, err.status || 400, { error: err.message, code: err.code || 'LOCATION_CREATE_FAILED' });
        }
        return true;
      }
      const loc = { id: randomUUID(), agencyId: agency.id, name: body?.name || 'New Location', timezone: body?.timezone || 'UTC', status: 'active', createdAt: new Date().toISOString() };
      state.locations = state.locations || [];
      state.locations.push(loc);
      await saveState?.();
      auditLog?.('agency.location.created', actor, { locationId: loc.id, name: loc.name });
      sendJson(res, 201, { location: loc });
      return true;
    }
  }

  const locStatusMatch = subPath.match(/^\/locations\/([^/]+)\/(archive|restore)$/);
  if (method === 'POST' && locStatusMatch) {
    if (!requireAdminOrPerm(actor, 'agency:locations:manage')) {
      sendJson(res, 403, { error: 'Insufficient permissions', code: 'FORBIDDEN' });
      return true;
    }
    const [, locId, action] = locStatusMatch;
    const targetStatus = action === 'archive' ? 'inactive' : 'active';
    if (pgPool) {
      const loc = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.setLocationStatus(tx, locId, targetStatus));
      if (!loc) { sendJson(res, 404, { error: 'Location not found' }); return true; }
      auditLog?.(`agency.location.${action}d`, actor, { locationId: locId });
      sendJson(res, 200, { location: loc });
      return true;
    }
    const loc = (state.locations || []).find(l => l.id === locId && l.agencyId === agency.id);
    if (!loc) { sendJson(res, 404, { error: 'Location not found' }); return true; }
    loc.status = targetStatus;
    await saveState?.();
    sendJson(res, 200, { location: loc });
    return true;
  }

  // 3. Team Members & Offboarding
  if (method === 'GET' && subPath === '/team') {
    const search = queryUrl.searchParams.get('search') || '';
    const status = queryUrl.searchParams.get('status') || 'all';
    if (pgPool) {
      const members = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.listTeamMembers(tx, { search, status }));
      sendJson(res, 200, { members });
      return true;
    }
    const mems = (state.records?.team || []).filter(m => m.agencyId === agency.id);
    sendJson(res, 200, { members: mems });
    return true;
  }

  const offboardMatch = subPath.match(/^\/team\/([^/]+)\/offboard$/);
  if (method === 'POST' && offboardMatch) {
    if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
      sendJson(res, 403, { error: 'Insufficient permissions to offboard team members', code: 'FORBIDDEN' });
      return true;
    }
    const userId = offboardMatch[1];
    if (pgPool) {
      try {
        const result = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.offboardMember(tx, { userId, actorId }));
        if (result.notFound) { sendJson(res, 404, { error: 'Team member not found' }); return true; }
        auditLog?.('agency.member.offboarded', actor, { targetUserId: userId, revokedSessions: result.revokedSessionsCount });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, err.status || 400, { error: err.message, code: err.code || 'OFFBOARD_FAILED' });
      }
      return true;
    }
    const mem = (state.records?.team || []).find(m => m.id === userId && m.agencyId === agency.id);
    if (!mem) { sendJson(res, 404, { error: 'Team member not found' }); return true; }
    mem.status = 'inactive';
    await saveState?.();
    auditLog?.('agency.member.offboarded', actor, { targetUserId: userId });
    sendJson(res, 200, { success: true, userId });
    return true;
  }

  // 4. Invitations Lifecycle
  if (subPath === '/invitations') {
    if (method === 'GET') {
      if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
        sendJson(res, 403, { error: 'Insufficient permissions', code: 'FORBIDDEN' });
        return true;
      }
      const invitations = pgPool
        ? await runInTenantTx(pgPool, tenantCtx, tx => govRepo.listInvitations(tx))
        : (state.agencyInvitations || []).filter(i => i.agencyId === agency.id);
      sendJson(res, 200, { invitations });
      return true;
    }
    if (method === 'POST') {
      if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
        sendJson(res, 403, { error: 'Insufficient permissions to invite users', code: 'FORBIDDEN' });
        return true;
      }
      const body = await readBody(req);
      if (pgPool) {
        try {
          const result = await runInTenantTx(pgPool, tenantCtx, tx =>
            govRepo.createInvitation(tx, { ...(body || {}), invitedBy: actorId })
          );
          auditLog?.('agency.invitation.created', actor, { inviteId: result.invitation.id, role: result.invitation.role });
          sendJson(res, 201, {
            invitation: result.invitation,
            deliveryNotice: 'Local/test adapter mode: no external email sent.',
            testToken: process.env.NODE_ENV !== 'production' ? result.rawToken : undefined
          });
        } catch (err) {
          sendJson(res, err.status || 400, { error: err.message, code: err.code || 'INVITE_FAILED' });
        }
        return true;
      }
      const inv = {
        id: randomUUID(),
        agencyId: agency.id,
        email: String(body?.email || '').toLowerCase().trim(),
        role: body?.role || 'member',
        status: 'pending',
        deliveryStatus: 'pending_local',
        createdAt: new Date().toISOString()
      };
      state.agencyInvitations = state.agencyInvitations || [];
      state.agencyInvitations.push(inv);
      await saveState?.();
      sendJson(res, 201, { invitation: inv, deliveryNotice: 'Local/test adapter mode: no external email sent.' });
      return true;
    }
  }

  const revokeInvMatch = subPath.match(/^\/invitations\/([^/]+)\/revoke$/);
  if (method === 'POST' && revokeInvMatch) {
    if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
      sendJson(res, 403, { error: 'Insufficient permissions', code: 'FORBIDDEN' });
      return true;
    }
    const inviteId = revokeInvMatch[1];
    if (pgPool) {
      const revoked = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.revokeInvitation(tx, { inviteId, actorId }));
      if (!revoked) { sendJson(res, 404, { error: 'Pending invitation not found' }); return true; }
      auditLog?.('agency.invitation.revoked', actor, { inviteId });
      sendJson(res, 200, { invitation: revoked });
      return true;
    }
    const inv = (state.agencyInvitations || []).find(i => i.id === inviteId && i.agencyId === agency.id);
    if (!inv) { sendJson(res, 404, { error: 'Invitation not found' }); return true; }
    inv.status = 'revoked';
    await saveState?.();
    sendJson(res, 200, { invitation: inv });
    return true;
  }

  // 5. Roles & Permissions
  if (subPath === '/roles') {
    if (method === 'GET') {
      if (pgPool) {
        const roles = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.listRoles(tx));
        sendJson(res, 200, { ...roles, permissionCatalog: PERMISSION_CATALOG });
        return true;
      }
      sendJson(res, 200, {
        builtinRoles: Object.values(BUILTIN_ROLE_TEMPLATES),
        customRoles: (state.agencyRoles || []).filter(r => r.agencyId === agency.id),
        permissionCatalog: PERMISSION_CATALOG
      });
      return true;
    }
    if (method === 'POST') {
      if (!requireAdminOrPerm(actor, 'agency:roles:manage')) {
        sendJson(res, 403, { error: 'Insufficient permissions to manage roles', code: 'FORBIDDEN' });
        return true;
      }
      const body = await readBody(req);
      if (pgPool) {
        try {
          const role = await runInTenantTx(pgPool, tenantCtx, tx =>
            govRepo.createCustomRole(tx, {
              ...(body || {}),
              actorRole: callerRole,
              actorPermissions: callerPermissions,
              actorId
            })
          );
          auditLog?.('agency.role.created', actor, { roleId: role.id, slug: role.slug });
          sendJson(res, 201, { role });
        } catch (err) {
          sendJson(res, err.status || 400, { error: err.message, code: err.code || 'ROLE_CREATE_FAILED' });
        }
        return true;
      }
      const role = { id: randomUUID(), agencyId: agency.id, ...(body || {}), isSystem: false };
      state.agencyRoles = state.agencyRoles || [];
      state.agencyRoles.push(role);
      await saveState?.();
      sendJson(res, 201, { role });
      return true;
    }
  }

  // 6. Active Sessions & Revocation
  if (method === 'GET' && subPath === '/sessions') {
    if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
      sendJson(res, 403, { error: 'Insufficient permissions', code: 'FORBIDDEN' });
      return true;
    }
    if (pgPool) {
      const sessions = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.listActiveSessions(tx));
      sendJson(res, 200, { sessions, mfaNotice: 'Native TOTP/WebAuthn MFA is not enabled in this local auth configuration.' });
      return true;
    }
    const sessions = (state.sessions || [])
      .filter(s => s.agencyId === agency.id && !s.revokedAt)
      .map(s => ({ id: s.id, userId: s.userId, userAgent: 'Browser session', expiresAt: s.expiresAt, createdAt: s.createdAt }));
    sendJson(res, 200, { sessions, mfaNotice: 'Native TOTP/WebAuthn MFA is not enabled in this local auth configuration.' });
    return true;
  }

  const revokeSessMatch = subPath.match(/^\/sessions\/([^/]+)\/revoke$/);
  if (method === 'POST' && revokeSessMatch) {
    if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
      sendJson(res, 403, { error: 'Insufficient permissions', code: 'FORBIDDEN' });
      return true;
    }
    const sessionId = revokeSessMatch[1];
    if (pgPool) {
      const revoked = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.revokeSession(tx, { sessionId, actorId }));
      if (!revoked) { sendJson(res, 404, { error: 'Active session not found' }); return true; }
      auditLog?.('agency.session.revoked', actor, { sessionId });
      sendJson(res, 200, { session: revoked });
      return true;
    }
    const sess = (state.sessions || []).find(s => s.id === sessionId && s.agencyId === agency.id);
    if (!sess) { sendJson(res, 404, { error: 'Session not found' }); return true; }
    sess.revokedAt = new Date().toISOString();
    await saveState?.();
    sendJson(res, 200, { session: { id: sess.id, revokedAt: sess.revokedAt } });
    return true;
  }

  // 7. Agency Onboarding Progress
  if (subPath === '/onboarding') {
    if (method === 'GET') {
      if (pgPool) {
        const onboarding = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.getOnboardingSummary(tx));
        sendJson(res, 200, { onboarding });
        return true;
      }
      const onboarding = computeOnboardingProgress({
        agency,
        locations: (state.locations || []).filter(l => l.agencyId === agency.id),
        members: (state.records?.team || []).filter(m => m.agencyId === agency.id),
        onboardingState: agency.onboardingState || {}
      });
      sendJson(res, 200, { onboarding });
      return true;
    }
    if (method === 'PATCH') {
      if (!requireAdminOrPerm(actor, 'agency:settings:write')) {
        sendJson(res, 403, { error: 'Agency settings permission required to update onboarding progress.', code: 'FORBIDDEN' });
        return true;
      }
      const body = await readBody(req);
      const allowedSteps = new Set(['agency_profile', 'regional_defaults', 'primary_location', 'team_and_roles', 'security_review']);
      if (body?.completedSteps !== undefined &&
          (!Array.isArray(body.completedSteps) ||
           body.completedSteps.some(step => typeof step !== 'string' || !allowedSteps.has(step)))) {
        sendJson(res, 400, { error: 'Onboarding contains an unknown setup step.', code: 'INVALID_ONBOARDING_STEPS' });
        return true;
      }
      if (pgPool) {
        const onboarding = await runInTenantTx(pgPool, tenantCtx, tx => govRepo.updateOnboardingState(tx, body || {}));
        sendJson(res, 200, { onboarding });
        return true;
      }
      agency.onboardingState = { ...(agency.onboardingState || {}), ...(body || {}) };
      await saveState?.();
      sendJson(res, 200, {
        onboarding: computeOnboardingProgress({
          agency,
          locations: (state.locations || []).filter(l => l.agencyId === agency.id),
          members: (state.records?.team || []).filter(m => m.agencyId === agency.id),
          onboardingState: agency.onboardingState
        })
      });
      return true;
    }
  }

  // 8. Zero-Trust Access Management (Overview, Grants, Exclusions, Revocations, Preview)
  if (subPath.startsWith('/access-management')) {
    const amSub = subPath.replace(/^\/access-management/, '') || '/';
    if (!pgPool && isStagingOrProdEnv()) {
      sendJson(res, 503, { error: 'PostgreSQL database required for access policy management', code: 'POLICY_PERSISTENCE_REQUIRED' });
      return true;
    }

    const activeLocId = ctx.activeLocation?.id || null;
    const loadAgencyAccessSnapshot = async () => {
      if (pgPool) {
        return runInTenantTx(pgPool, { agencyId: agency.id, locationId: activeLocId, actorId }, async (tx) => {
          const [members, policies] = await Promise.all([
            policiesRepo.listAgencyMembersWithUsers(tx),
            policiesRepo.listAgencyPolicies(tx, { includeRevoked: true, includeExpired: true })
          ]);
          return { agencyUsers: members, agencyPolicies: policies };
        });
      }
      state.accessPolicies = state.accessPolicies || [];
      const agencyMembers = (state.memberships || []).filter(m => m.agencyId === agency.id);
      const agencyUsers = agencyMembers.map(m => {
        const u = (state.users || []).find(usr => usr.id === m.userId) || {};
        return { id: m.userId, userId: m.userId, name: u.name || m.userId, email: u.email || '', status: u.status || 'active', role: m.role, membershipStatus: m.status || 'active', locationIds: m.locationIds || [] };
      });
      const agencyPolicies = state.accessPolicies.filter(p => p.agencyId === agency.id);
      return { agencyUsers, agencyPolicies };
    };

    if (method === 'GET' && amSub === '/overview') {
      if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
        sendJson(res, 403, { error: 'Forbidden: access management requires admin authority', code: 'FORBIDDEN' });
        return true;
      }
      const { agencyUsers, agencyPolicies } = await loadAgencyAccessSnapshot();
      const activePolicies = agencyPolicies.filter(p => !p.revokedAt && (!p.expiresAt || Date.parse(p.expiresAt) > Date.now()));
      const excludedUserIds = new Set(activePolicies.filter(p => p.effect === 'deny').map(p => p.subjectId));
      const agencyWideUserIds = new Set(activePolicies.filter(p => p.effect === 'allow' && p.dataScope === 'agency' && p.subjectId).map(p => p.subjectId));
      const hasAllActiveAgencyGrant = activePolicies.some(p => p.effect === 'allow' && p.subjectType === 'all_active_users' && p.dataScope === 'agency');
      const overview = {
        totalUsers: agencyUsers.length,
        activeUsers: agencyUsers.filter(u => u.status === 'active' && u.membershipStatus === 'active').length,
        restrictedUsers: excludedUserIds.size,
        suspendedUsers: agencyUsers.filter(u => u.status !== 'active' || u.membershipStatus !== 'active').length,
        agencyWideUsers: hasAllActiveAgencyGrant ? Math.max(0, agencyUsers.length - excludedUserIds.size) : agencyWideUserIds.size,
        locationScopedUsers: agencyUsers.filter(u => Array.isArray(u.locationIds) && u.locationIds.length > 0).length,
        pendingInvitations: (state.invitations || []).filter(i => i.agencyId === agency.id && i.status === 'pending').length,
        activePoliciesCount: activePolicies.length
      };
      sendJson(res, 200, { overview, members: agencyUsers, policies: agencyPolicies });
      return true;
    }

    if (method === 'POST' && amSub === '/grants') {
      const body = (await readBody(req)) || {};
      const { module = 'crm', permission, dataScope = 'own', targetType = 'user', userIds = [], teamIds = [], locationIds = [], expiresAt = null, reason = '' } = body;

      const authority = canRoleGrantPolicy({ callerRole, module, permission, dataScope });
      if (!authority.allowed) {
        sendJson(res, authority.code === 'INVALID_DATA_SCOPE' ? 400 : 403, { error: authority.reason, code: authority.code });
        return true;
      }
      if (!['user', 'all_active_users', 'team'].includes(targetType)) {
        sendJson(res, 400, { error: 'Invalid targetType (must be user, all_active_users, or team)', code: 'INVALID_TARGET_TYPE' });
        return true;
      }
      const normMod = String(module).toLowerCase();
      if (normMod !== '*' && !PERMISSION_CATALOG[normMod]) {
        sendJson(res, 400, { error: 'Invalid module', code: 'INVALID_MODULE' });
        return true;
      }
      if (!permission || (permission !== '*' && !ALL_PERMISSIONS.includes(permission))) {
        sendJson(res, 400, { error: 'Invalid or unrecognized permission', code: 'INVALID_PERMISSION' });
        return true;
      }
      if (normMod !== '*' && permission !== '*' && !PERMISSION_CATALOG[normMod].includes(permission)) {
        sendJson(res, 400, { error: `Permission ${permission} does not belong to module ${normMod}`, code: 'MODULE_PERMISSION_MISMATCH' });
        return true;
      }
      if (body.isPlatformAdmin) {
        sendJson(res, 403, { error: 'Cannot grant platform-admin privilege from agency scope', code: 'ESCALATION_FORBIDDEN' });
        return true;
      }
      if (expiresAt !== null && expiresAt !== undefined && expiresAt !== '') {
        const expMs = Date.parse(expiresAt);
        if (Number.isNaN(expMs) || expMs <= Date.now()) {
          sendJson(res, 400, { error: 'expiresAt must be a valid future timestamp', code: 'INVALID_EXPIRY' });
          return true;
        }
      }

      const { agencyUsers } = await loadAgencyAccessSnapshot();
      const agencyUserMap = new Map(agencyUsers.map(u => [u.id, u]));
      const cleanLocIds = Array.isArray(locationIds) ? Array.from(new Set(locationIds.map(String).filter(Boolean))) : [];
      const cleanTeamIds = Array.isArray(teamIds) ? Array.from(new Set(teamIds.map(String).filter(Boolean))) : [];

      let subjects = [null];
      if (targetType === 'user') {
        if (!Array.isArray(userIds) || userIds.length === 0) {
          sendJson(res, 400, { error: 'userIds must be a non-empty array', code: 'INVALID_TARGET_USERS' });
          return true;
        }
        const uniqueUsers = Array.from(new Set(userIds.map(String).filter(Boolean)));
        if (uniqueUsers.length === 0 || uniqueUsers.length > 500) {
          sendJson(res, 400, { error: 'userIds must contain 1 to 500 unique users', code: 'INVALID_TARGET_USERS' });
          return true;
        }
        for (const uid of uniqueUsers) {
          const member = agencyUserMap.get(uid);
          if (!member) {
            sendJson(res, 403, { error: 'Cannot grant access to user outside your agency', code: 'CROSS_TENANT_USER_FORBIDDEN' });
            return true;
          }
          if (member.membershipStatus !== 'active' || member.status !== 'active') {
            sendJson(res, 400, { error: `Target user ${uid} does not have an active membership`, code: 'INACTIVE_TARGET_USER' });
            return true;
          }
          if (member.role === 'owner' && callerRole !== 'owner') {
            sendJson(res, 403, { error: 'Admin cannot modify owner access policies', code: 'OWNER_PROTECTION' });
            return true;
          }
        }
        subjects = uniqueUsers;
      } else if (targetType === 'team') {
        if (cleanTeamIds.length === 0 || cleanTeamIds.length > 100) {
          sendJson(res, 400, { error: 'teamIds must be a non-empty array for team grants', code: 'INVALID_TARGET_TEAMS' });
          return true;
        }
        subjects = cleanTeamIds;
      }

      if (pgPool) {
        try {
          const created = await runInTenantTx(pgPool, { agencyId: agency.id, locationId: activeLocId, actorId }, async (tx) => {
            if (cleanLocIds.length > 0) {
              const locCheck = await policiesRepo.validateAgencyLocations(tx, cleanLocIds);
              if (!locCheck.valid) {
                const err = new Error('Location does not belong to this agency');
                err.code = 'INVALID_LOCATION';
                throw err;
              }
            }
            if (targetType === 'team') {
              const teamCheck = await policiesRepo.validateAgencyTeams(tx, cleanTeamIds);
              if (!teamCheck.valid) {
                const err = new Error('Team does not belong to this agency');
                err.code = 'INVALID_TEAM';
                throw err;
              }
            }
            const grantInputs = subjects.map(sid => ({
              subjectType: targetType,
              subjectId: sid,
              module: normMod,
              permission,
              dataScope,
              locationIds: cleanLocIds,
              expiresAt: expiresAt || null,
              reason: String(reason || '').slice(0, 200)
            }));
            return policiesRepo.createGrantsTransactional(tx, { grants: grantInputs, actorId });
          });
          auditLog?.('agency.access_policy.granted', actor, { count: created.length, module: normMod, permission, dataScope, targetType });
          sendJson(res, 201, { policies: created });
          return true;
        } catch (err) {
          if (err.code === 'INVALID_LOCATION' || err.code === 'INVALID_TEAM') {
            sendJson(res, 403, { error: err.message, code: err.code });
            return true;
          }
          throw err;
        }
      }

      // Dev/test JSON fallback
      if (cleanLocIds.length > 0) {
        const agencyLocIds = new Set((state.locations || []).filter(l => l.agencyId === agency.id).map(l => l.id));
        if (cleanLocIds.some(lid => !agencyLocIds.has(lid))) {
          sendJson(res, 403, { error: 'Location does not belong to this agency', code: 'INVALID_LOCATION' });
          return true;
        }
      }
      if (targetType === 'team') {
        const agencyTeamIds = new Set((state.agencyTeams || []).filter(t => t.agencyId === agency.id).map(t => t.id));
        if (cleanTeamIds.some(tid => !agencyTeamIds.has(tid))) {
          sendJson(res, 403, { error: 'Team does not belong to this agency', code: 'INVALID_TEAM' });
          return true;
        }
      }
      state.accessPolicies = state.accessPolicies || [];
      const created = [];
      for (const sid of subjects) {
        const policy = {
          id: randomUUID(),
          agencyId: agency.id,
          subjectType: targetType,
          subjectId: sid,
          module: normMod,
          permission,
          dataScope,
          locationIds: cleanLocIds,
          effect: 'allow',
          expiresAt: expiresAt || null,
          grantedBy: actorId,
          revokedAt: null,
          revokedBy: null,
          reason: String(reason || '').slice(0, 200),
          createdAt: new Date().toISOString()
        };
        state.accessPolicies.push(policy);
        created.push(policy);
      }
      await saveState?.();
      auditLog?.('agency.access_policy.granted', actor, { count: created.length, module: normMod, permission, dataScope, targetType });
      sendJson(res, 201, { policies: created });
      return true;
    }

    if (method === 'POST' && amSub === '/exclusions') {
      if (callerRole !== 'owner' && callerRole !== 'admin') {
        sendJson(res, 403, { error: 'Only agency owner or admin may exclude users', code: 'FORBIDDEN' });
        return true;
      }
      const body = (await readBody(req)) || {};
      const { userIds = [], module = '*', permission = '*', locationIds = [], reason = 'Explicit admin exclusion' } = body;
      if (!Array.isArray(userIds) || userIds.length === 0) {
        sendJson(res, 400, { error: 'userIds array required', code: 'INVALID_TARGET_USERS' });
        return true;
      }
      const uniqueUsers = Array.from(new Set(userIds.map(String).filter(Boolean)));
      if (uniqueUsers.length === 0 || uniqueUsers.length > 500) {
        sendJson(res, 400, { error: 'userIds must contain 1 to 500 unique users', code: 'INVALID_TARGET_USERS' });
        return true;
      }

      const { agencyUsers } = await loadAgencyAccessSnapshot();
      const agencyUserMap = new Map(agencyUsers.map(u => [u.id, u]));
      for (const uid of uniqueUsers) {
        const targetMember = agencyUserMap.get(uid);
        if (!targetMember) {
          sendJson(res, 403, { error: 'Cannot exclude user outside your agency', code: 'CROSS_TENANT_USER_FORBIDDEN' });
          return true;
        }
        if (targetMember.role === 'owner' && callerRole !== 'owner') {
          sendJson(res, 403, { error: 'Admin cannot exclude agency owner', code: 'OWNER_PROTECTION' });
          return true;
        }
      }

      const cleanLocIds = Array.isArray(locationIds) ? Array.from(new Set(locationIds.map(String).filter(Boolean))) : [];
      const normMod = String(module).toLowerCase();

      if (pgPool) {
        const created = await runInTenantTx(pgPool, { agencyId: agency.id, locationId: activeLocId, actorId }, async (tx) => {
          if (cleanLocIds.length > 0) {
            const locCheck = await policiesRepo.validateAgencyLocations(tx, cleanLocIds);
            if (!locCheck.valid) {
              const err = new Error('Location does not belong to this agency');
              err.code = 'INVALID_LOCATION';
              throw err;
            }
          }
          const exclusions = uniqueUsers.map(uid => ({
            subjectId: uid,
            module: normMod,
            permission,
            locationIds: cleanLocIds,
            reason: String(reason || '').slice(0, 200)
          }));
          return policiesRepo.createExclusionsTransactional(tx, { exclusions, actorId });
        }).catch(err => {
          if (err.code === 'INVALID_LOCATION') {
            sendJson(res, 403, { error: err.message, code: err.code });
            return null;
          }
          throw err;
        });
        if (!created) return true;
        auditLog?.('agency.access_policy.excluded', actor, { userIds: uniqueUsers, module: normMod, permission });
        sendJson(res, 201, { exclusions: created });
        return true;
      }

      state.accessPolicies = state.accessPolicies || [];
      const created = [];
      for (const uid of uniqueUsers) {
        const policy = {
          id: randomUUID(),
          agencyId: agency.id,
          subjectType: 'exclusion',
          subjectId: uid,
          module: normMod,
          permission,
          dataScope: 'none',
          locationIds: cleanLocIds,
          effect: 'deny',
          expiresAt: null,
          grantedBy: actorId,
          revokedAt: null,
          revokedBy: null,
          reason: String(reason || '').slice(0, 200),
          createdAt: new Date().toISOString()
        };
        state.accessPolicies.push(policy);
        created.push(policy);
      }
      await saveState?.();
      auditLog?.('agency.access_policy.excluded', actor, { userIds: uniqueUsers, module: normMod, permission });
      sendJson(res, 201, { exclusions: created });
      return true;
    }

    if (method === 'POST' && amSub === '/revoke') {
      if (callerRole !== 'owner' && callerRole !== 'admin') {
        sendJson(res, 403, { error: 'Only agency owner or admin may revoke access', code: 'FORBIDDEN' });
        return true;
      }
      const body = (await readBody(req)) || {};
      const { policyIds = [], userIds = [], module = null, locationId = null, offboardUserId = null } = body;
      const { agencyUsers, agencyPolicies } = await loadAgencyAccessSnapshot();
      const agencyUserMap = new Map(agencyUsers.map(u => [u.id, u]));

      if (offboardUserId) {
        const targetMember = agencyUserMap.get(offboardUserId);
        if (!targetMember) {
          sendJson(res, 404, { error: 'Member not found in agency', code: 'MEMBER_NOT_FOUND' });
          return true;
        }
        if (targetMember.role === 'owner') {
          sendJson(res, 403, { error: 'Cannot offboard agency owner', code: 'OWNER_PROTECTION' });
          return true;
        }
      }

      if (pgPool) {
        const revoked = await runInTenantTx(pgPool, { agencyId: agency.id, locationId: activeLocId, actorId }, async (tx) => {
          return policiesRepo.revokeTransactional(tx, { policyIds, userIds, module, locationId, offboardUserId, actorId });
        });
        auditLog?.('agency.access_policy.revoked', actor, { revokedCount: revoked.length, offboardUserId, module, locationId });
        sendJson(res, 200, { success: true, revokedCount: revoked.length, offboardUserId: offboardUserId || null });
        return true;
      }

      const nowIso = new Date().toISOString();
      let revokedCount = 0;
      if (offboardUserId) {
        const targetMember = (state.memberships || []).find(m => m.agencyId === agency.id && m.userId === offboardUserId);
        if (targetMember) {
          targetMember.status = 'revoked';
          targetMember.revokedAt = nowIso;
        }
        for (const sess of (state.sessions || [])) {
          if (sess.userId === offboardUserId && (!sess.agencyId || sess.agencyId === agency.id)) {
            sess.revokedAt = nowIso;
          }
        }
      }

      for (const p of agencyPolicies) {
        if (p.revokedAt) continue;
        const matchPolicy = Array.isArray(policyIds) && policyIds.includes(p.id);
        const matchUser = (Array.isArray(userIds) && userIds.includes(p.subjectId)) || (offboardUserId && p.subjectId === offboardUserId);
        const matchMod = module && p.module === String(module).toLowerCase();
        const matchLoc = locationId && Array.isArray(p.locationIds) && p.locationIds.includes(locationId);
        if (matchPolicy || matchUser || matchMod || matchLoc) {
          p.revokedAt = nowIso;
          p.revokedBy = actorId;
          revokedCount++;
        }
      }
      await saveState?.();
      auditLog?.('agency.access_policy.revoked', actor, { revokedCount, offboardUserId, module, locationId });
      sendJson(res, 200, { success: true, revokedCount, offboardUserId: offboardUserId || null });
      return true;
    }

    if (method === 'GET' && amSub === '/preview') {
      if (!requireAdminOrPerm(actor, 'agency:users:manage')) {
        sendJson(res, 403, { error: 'Forbidden', code: 'FORBIDDEN' });
        return true;
      }
      const targetUserId = queryUrl.searchParams.get('userId');
      const targetModule = queryUrl.searchParams.get('module') || 'crm';
      const { agencyUsers, agencyPolicies } = await loadAgencyAccessSnapshot();
      const targetMember = agencyUsers.find(m => m.id === targetUserId);
      if (!targetMember) {
        sendJson(res, 404, { error: 'Member not found in agency' });
        return true;
      }
      let teamIds = [];
      if (pgPool) {
        teamIds = await runInTenantTx(pgPool, { agencyId: agency.id, locationId: activeLocId, actorId }, tx =>
          policiesRepo.listActiveTeamIdsForUser(tx, targetUserId)
        );
      } else {
        teamIds = (state.agencyTeamMembers || []).filter(m => m.agencyId === agency.id && m.userId === targetUserId).map(m => m.teamId);
      }
      const simulatedActor = {
        user: { id: targetMember.id, status: targetMember.status },
        membership: { agencyId: agency.id, role: targetMember.role, status: targetMember.membershipStatus, locationIds: targetMember.locationIds },
        locations: targetMember.locationIds || []
      };
      const perms = PERMISSION_CATALOG[targetModule] || ALL_PERMISSIONS.slice(0, 6);
      const preview = perms.map(perm => ({
        permission: perm,
        ...evaluateDataAccess({ actor: simulatedActor, permission: perm, module: targetModule, policies: agencyPolicies, teamIds })
      }));
      sendJson(res, 200, { userId: targetUserId, module: targetModule, role: targetMember.role, preview });
      return true;
    }
  }

  return false;
}
