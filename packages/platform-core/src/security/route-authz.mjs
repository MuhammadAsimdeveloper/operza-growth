/**
 * ============================================================================
 * Operza Platform-Wide Route Authorization & Zero-Trust Policy Engine
 * ============================================================================
 * Consolidates API-key scope checking, cookie-session RBAC role enforcement,
 * and Zero-Trust Data Access Scope evaluation (own, assigned, team, location,
 * agency, none) with explicit individual exclusions and expiry.
 * Fails closed when actor is missing, suspended, or lacks permission/scope.
 */

import { BUILTIN_ROLE_TEMPLATES, getPermissionsForRole, hasPermission } from '../agency-governance-2-0.mjs';

export const POLICY_VERSION = '2026.24.0';
export const ACCESS_SCOPES = Object.freeze(['own', 'assigned', 'team', 'location', 'agency', 'none']);

const SCOPE_RANK = Object.freeze({
  none: 0,
  own: 1,
  assigned: 2,
  team: 3,
  location: 4,
  agency: 5
});

const LEGACY_SCOPE_EQUIVALENTS = Object.freeze({
  'crm:read': ['contacts:read'],
  'crm:write': ['contacts:create', 'contacts:write'],
  'payments:read': ['orders:read', 'billing:read'],
  'payments:write': ['invoices:write', 'refunds:approve', 'payments:configure'],
  'invoices:read': ['billing:read', 'orders:read'],
  'support:read': ['conversations:read'],
  'support:write': ['conversations:write', 'tickets:manage'],
  'forms:read': ['campaigns:read', 'contacts:read'],
  'forms:write': ['campaigns:write', 'contacts:write'],
  'funnels:read': ['campaigns:read', 'agency:settings:read'],
  'funnels:write': ['campaigns:write'],
  'websites:read': ['campaigns:read', 'agency:settings:read'],
  'websites:write': ['campaigns:write'],
  'pipelines:read': ['opportunities:manage', 'contacts:read'],
  'pipelines:write': ['opportunities:manage'],
  'opportunities:read': ['opportunities:manage', 'contacts:read'],
  'opportunities:write': ['opportunities:manage'],
  'reviews:read': ['contacts:read'],
  'reviews:write': ['contacts:write'],
  'tasks:read': ['contacts:read'],
  'tasks:write': ['contacts:write'],
  'scheduling:read': ['contacts:read'],
  'scheduling:write': ['contacts:write'],
  'consents:read': ['consents:manage', 'contacts:read'],
  'consents:write': ['consents:manage'],
  'integrations:read': ['agency:settings:read'],
  'integrations:write': ['agency:settings:write'],
  'portal:read': ['agency:settings:read', 'contacts:read'],
  'portal:write': ['agency:settings:write', 'tickets:manage']
});

export function resolveActorPermissions(actor) {
  if (!actor) return [];
  if (actor.apiKey) {
    return Array.isArray(actor.scopes) ? actor.scopes : [];
  }
  if (Array.isArray(actor.permissions) && actor.permissions.length > 0) {
    return actor.permissions;
  }
  const roleSlug = String(actor.membership?.role || actor.user?.role || '').toLowerCase();
  if (!roleSlug) return [];
  if (BUILTIN_ROLE_TEMPLATES[roleSlug]) {
    return BUILTIN_ROLE_TEMPLATES[roleSlug].permissions;
  }
  return getPermissionsForRole(roleSlug, actor.customRoles || []);
}

export function checkActorPermission(actor, requiredPerm, alternativePerms = []) {
  if (!actor) return false;
  if (actor.user?.status && actor.user.status !== 'active') return false;
  if (actor.membership?.status && actor.membership.status !== 'active') return false;

  const granted = resolveActorPermissions(actor);
  if (granted.includes('*') || granted.includes('all')) return true;

  const candidates = [requiredPerm, ...(Array.isArray(alternativePerms) ? alternativePerms : [])].filter(Boolean);
  for (const perm of candidates) {
    if (hasPermission(granted, perm)) return true;
    if (!actor.apiKey) {
      const equivalents = LEGACY_SCOPE_EQUIVALENTS[perm];
      if (equivalents && equivalents.some(eq => hasPermission(granted, eq))) {
        return true;
      }
    }
  }
  return false;
}

export function canActorViewFinancials(actor) {
  return checkActorPermission(actor, 'billing:read', ['orders:read', 'payments:read', 'reports:financial:read', 'agency:billing:manage']);
}

export function isPlatformAdminActor(actor) {
  return Boolean(actor?.isPlatformAdmin === true || actor?.user?.isPlatformAdmin === true);
}

function isPolicyActive(policy, nowMs) {
  if (!policy || policy.revokedAt || policy.revoked_at) return false;
  const exp = policy.expiresAt || policy.expires_at;
  if (exp) {
    const expMs = Date.parse(exp);
    if (!Number.isNaN(expMs) && expMs <= nowMs) return false;
  }
  return true;
}

function policyMatchesTarget(policy, module, permission) {
  const pMod = String(policy.module || '').toLowerCase();
  const pPerm = String(policy.permission || '');
  const modOk = pMod === '*' || pMod === String(module || '').toLowerCase();
  const permOk = pPerm === '*' || pPerm === permission;
  return modOk && permOk;
}

/**
 * Evaluates Zero-Trust Data Access for an actor against a module, permission,
 * optional resource record, and active agency access policies.
 */
export function evaluateDataAccess({
  actor,
  permission,
  module,
  resource = null,
  policies = [],
  locationId = null,
  teamIds = [],
  now = new Date()
}) {
  const deny = (reasonCode, effectiveScope = 'none', source = 'policy') => ({
    allowed: false,
    decision: 'deny',
    reasonCode,
    effectiveScope,
    policyVersion: POLICY_VERSION,
    source
  });

  if (!actor) return deny('UNAUTHENTICATED');
  if (actor.user?.status && actor.user.status !== 'active') return deny('USER_INACTIVE');
  if (actor.membership?.status && actor.membership.status !== 'active') return deny('MEMBERSHIP_INACTIVE');

  const actorUserId = actor.user?.id || actor.keyId || null;
  const actorAgencyId = actor.membership?.agencyId || actor.agencyId || null;
  const roleSlug = String(actor.membership?.role || actor.user?.role || '').toLowerCase();
  const nowMs = now instanceof Date ? now.getTime() : Date.now();

  // 1. Cross-agency tenant boundary (never overridable by any policy)
  if (resource?.agencyId && actorAgencyId && resource.agencyId !== actorAgencyId) {
    return deny('CROSS_TENANT_DENIED');
  }

  // 2. Location membership boundary
  const targetLocId = resource?.locationId || locationId;
  if (targetLocId && Array.isArray(actor.locations) && actor.locations.length > 0) {
    const allowedLocs = new Set(actor.locations.map(l => (typeof l === 'string' ? l : l.id)));
    if (!allowedLocs.has(targetLocId)) {
      return deny('LOCATION_SCOPE_DENIED');
    }
  }

  const agencyPolicies = (Array.isArray(policies) ? policies : []).filter(p =>
    (!p.agencyId || !actorAgencyId || p.agencyId === actorAgencyId) &&
    isPolicyActive(p, nowMs) &&
    policyMatchesTarget(p, module, permission)
  );

  // 3. Explicit individual exclusion overrides broader grants
  const excluded = agencyPolicies.find(p =>
    (p.effect === 'deny' || p.subjectType === 'exclusion' || p.subject_type === 'exclusion') &&
    (p.subjectId === actorUserId || p.subject_id === actorUserId)
  );
  if (excluded) {
    return deny('EXPLICIT_USER_EXCLUSION', 'none', 'exclusion');
  }

  // 4. Determine effective permission & data scope
  let hasRolePerm = checkActorPermission(actor, permission);
  let effectiveScope = 'none';
  let source = 'default_deny';

  if (hasRolePerm) {
    if (roleSlug === 'owner' || roleSlug === 'admin' || actor.apiKey) {
      effectiveScope = 'agency';
      source = 'role_admin';
    } else if (roleSlug === 'location_manager' || roleSlug === 'operations_manager') {
      effectiveScope = 'location';
      source = 'role_location';
    } else {
      effectiveScope = 'own';
      source = 'role_own';
    }
  }

  // Apply explicit allow grants (user, team, all_active_users)
  for (const p of agencyPolicies) {
    if (p.effect === 'deny') continue;
    const sType = p.subjectType || p.subject_type;
    const sId = p.subjectId || p.subject_id;
    const locs = p.locationIds || p.location_ids || [];
    if (Array.isArray(locs) && locs.length > 0 && targetLocId && !locs.includes(targetLocId)) {
      continue;
    }

    const matchesSubject =
      (sType === 'user' && sId === actorUserId) ||
      (sType === 'all_active_users') ||
      (sType === 'team' && Array.isArray(teamIds) && teamIds.includes(sId));

    if (matchesSubject) {
      const pScope = p.dataScope || p.data_scope || 'own';
      if (pScope === 'none') continue;
      hasRolePerm = true;
      if (SCOPE_RANK[pScope] > SCOPE_RANK[effectiveScope]) {
        effectiveScope = pScope;
        source = sType === 'all_active_users' ? 'agency_grant' : `${sType}_grant`;
      }
    }
  }

  if (!hasRolePerm || effectiveScope === 'none') {
    return deny('INSUFFICIENT_PERMISSION_OR_SCOPE', 'none', source);
  }

  // 5. Resource-level ownership / scope enforcement
  if (resource) {
    if (effectiveScope === 'agency' || effectiveScope === 'location') {
      return { allowed: true, decision: 'allow', reasonCode: 'ALLOWED_BY_SCOPE', effectiveScope, policyVersion: POLICY_VERSION, source };
    }
    const ownerId = resource.ownerUserId || resource.owner_user_id || resource.createdBy || resource.created_by || null;
    const assignedId = resource.assignedTo || resource.assigned_to || null;
    const resTeamId = resource.teamId || resource.team_id || null;

    if (!ownerId && !assignedId && !resTeamId) {
      return deny('UNOWNED_LEGACY_RECORD_RESTRICTED', effectiveScope, source);
    }
    if (effectiveScope === 'own') {
      if (ownerId === actorUserId || assignedId === actorUserId) {
        return { allowed: true, decision: 'allow', reasonCode: 'ALLOWED_OWNER_OR_ASSIGNEE', effectiveScope, policyVersion: POLICY_VERSION, source };
      }
      return deny('OWNERSHIP_REQUIRED', effectiveScope, source);
    }
    if (effectiveScope === 'assigned') {
      if (assignedId === actorUserId || ownerId === actorUserId) {
        return { allowed: true, decision: 'allow', reasonCode: 'ALLOWED_ASSIGNED', effectiveScope, policyVersion: POLICY_VERSION, source };
      }
      return deny('ASSIGNMENT_REQUIRED', effectiveScope, source);
    }
    if (effectiveScope === 'team') {
      if (ownerId === actorUserId || assignedId === actorUserId || (resTeamId && teamIds.includes(resTeamId))) {
        return { allowed: true, decision: 'allow', reasonCode: 'ALLOWED_TEAM', effectiveScope, policyVersion: POLICY_VERSION, source };
      }
      return deny('TEAM_SCOPE_REQUIRED', effectiveScope, source);
    }
  }

  return { allowed: true, decision: 'allow', reasonCode: 'ALLOWED', effectiveScope, policyVersion: POLICY_VERSION, source };
}

export function filterRecordsByAccessPolicy({ actor, permission, module, records = [], policies = [], locationId = null, teamIds = [] }) {
  return (Array.isArray(records) ? records : []).filter(rec =>
    evaluateDataAccess({ actor, permission, module, resource: rec, policies, locationId, teamIds }).allowed
  );
}
