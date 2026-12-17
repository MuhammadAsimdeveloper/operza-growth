/**
 * ============================================================================
 * Operza Unified Frontend API Client
 * ============================================================================
 * 
 * Provides type-safe REST communication with the Operza Backend API server:
 * 1. Automatic Tenant Header: Injects `x-operza-location` header for multi-tenancy.
 * 2. Credentials Inclusion: Manages HTTP-only session cookies and CSRF tokens.
 * 3. Module Namespaces: Auth, CRM collections, Telephony (A2P 10DLC), Agency Snapshots
 *    (diff & sync), Funnels, Workflows, Client Portal, Copilot SSE streaming, and Billing.
 */

const BASE = '';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

export async function request<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  // Pass active location/agency headers if saved
  if (typeof localStorage !== 'undefined') {
    const activeLoc = localStorage.getItem('operza_active_location');
    if (activeLoc && !headers.has('x-operza-location')) {
      headers.set('x-operza-location', activeLoc);
    }
    const activeAgency = localStorage.getItem('operza_active_agency');
    if (activeAgency && !headers.has('x-operza-agency')) {
      headers.set('x-operza-agency', activeAgency);
    }
  }

  // Auto-inject CSRF token for mutating requests in browser environment
  const method = (options.method || 'GET').toUpperCase();
  if (typeof document !== 'undefined' && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !headers.has('x-operza-csrf')) {
    const csrfMatch = document.cookie.match(/(?:^|;\s*)operza_csrf=([^;]+)/);
    if (csrfMatch) {
      headers.set('x-operza-csrf', decodeURIComponent(csrfMatch[1]));
    }
  }

  const response = await fetch(`${BASE}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include'
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new ApiError(
      errorBody.error || `Request failed with status ${response.status}`,
      response.status,
      errorBody.code,
      errorBody
    );
  }

  return response.json();
}

export const api = {
  auth: {
    signup: (data: { name: string; email: string; password: string; agencyName?: string }) =>
      request('/api/auth/signup', { method: 'POST', body: JSON.stringify(data) }),
    login: (data: { email: string; password: string }) =>
      request('/api/auth/login', { method: 'POST', body: JSON.stringify(data) }),
    google: (data: { email: string; name?: string; avatar?: string; credential?: string }) =>
      request('/api/auth/google', { method: 'POST', body: JSON.stringify(data) }),
    sendMagicLink: (email: string) =>
      request<{ success: boolean; message: string; devCode?: string }>('/api/auth/magic-link', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    verifyOtp: (data: { email: string; code: string; name?: string }) =>
      request('/api/auth/verify-otp', { method: 'POST', body: JSON.stringify(data) }),
    session: () => request('/api/auth/session'),
    logout: () => request('/api/auth/logout', { method: 'POST' }),
  },
  workspace: {
    reset: (mode: 'clean' | 'demo' = 'clean') =>
      request<{ success: boolean; mode: string; message: string }>('/api/workspace/reset', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      }),
  },
  crm: {
    list: <T = any>(collection: string) => request<{ data: T[]; total?: number }>(`/api/crm/${collection}`),
    create: <T = any>(collection: string, data: any) =>
      request<T>(`/api/crm/${collection}`, { method: 'POST', body: JSON.stringify(data) }),
    update: <T = any>(collection: string, id: string, data: any) =>
      request<T>(`/api/crm/${collection}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (collection: string, id: string) =>
      request(`/api/crm/${collection}/${id}`, { method: 'DELETE' }),
  },
  contacts: {
    bulkTag: (contactIds: string[], tag: string) =>
      request('/api/crm/contacts/bulk-tag', { method: 'POST', body: JSON.stringify({ contactIds, tag }) }),
    importCsv: (csv: string) =>
      request('/api/crm/contacts/import', { method: 'POST', body: JSON.stringify({ csv }) }),
    merge: (primaryId: string, mergeIds: string[]) =>
      request('/api/crm/contacts/merge', { method: 'POST', body: JSON.stringify({ primaryId, mergeIds }) }),
    getTimeline: (id: string) =>
      request(`/api/crm/contacts/${id}/timeline`),
  },
  forms: {
    getPublic: (slug: string) => request<any>(`/api/forms/public/${slug}`),
    submitPublic: (slug: string, answers: Record<string, any>, source?: string) =>
      request<{ success: boolean; contactId: string; submissionId?: string }>(`/api/forms/submit/${slug}`, {
        method: 'POST',
        body: JSON.stringify({ answers, source }),
      }),
    publish: (id: string, published?: boolean) =>
      request<{ success: boolean; form: any }>(`/api/forms/${id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ published }),
      }),
    getSubmissions: (formId?: string) =>
      request<{ submissions: any[] }>(formId ? `/api/forms/${formId}/submissions` : '/api/forms/submissions'),
  },
  events: {
    list: () => request<{ events: any[]; persistence?: { mode: string; available: boolean } }>('/api/events'),
    create: (data: any) => request<{ event: any }>('/api/events', { method: 'POST', body: JSON.stringify(data) }),
    get: (id: string) => request<{ event: any }>(`/api/events/${encodeURIComponent(id)}`),
    publish: (id: string) => request<{ event: any }>(`/api/events/${encodeURIComponent(id)}/publish`, { method: 'POST', body: '{}' }),
    cancel: (id: string) => request<{ event: any }>(`/api/events/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
    attendees: (id: string) => request<{ attendees: any[] }>(`/api/events/${encodeURIComponent(id)}/attendees`),
    checkIn: (id: string, data: { registrationId?: string; ticketCode?: string }) =>
      request<{ success: boolean; attendee: any }>(`/api/events/${encodeURIComponent(id)}/check-in`, { method: 'POST', body: JSON.stringify(data) }),
    cancelAttendee: (eventId: string, registrationId: string) =>
      request<{ success: boolean; attendee: any }>(`/api/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(registrationId)}/cancel`, { method: 'POST', body: '{}' }),
    getPublic: (slug: string) => request<{ event: any }>(`/api/events/public/${encodeURIComponent(slug)}`),
    registerPublic: (slug: string, data: any, idempotencyKey?: string) =>
      request<any>(`/api/events/public/${encodeURIComponent(slug)}/register`, {
        method: 'POST',
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
        body: JSON.stringify(data)
      }),
    cancelPublic: (slug: string, cancellationToken: string) =>
      request<{ success: boolean; cancelled: boolean; message: string }>(
        `/api/events/public/${encodeURIComponent(slug)}/cancel`,
        { method: 'POST', body: JSON.stringify({ cancellationToken }) }
      ),
  },
  calendars: {
    getPublic: (idOrSlug: string, date?: string) =>
      request(`/api/calendars/public/${idOrSlug}${date ? `?date=${encodeURIComponent(date)}` : ''}`),
    bookPublic: (idOrSlug: string, data: { name: string; email: string; phone?: string; date: string; timeSlot: string; notes?: string }) =>
      request(`/api/calendars/book/${idOrSlug}`, { method: 'POST', body: JSON.stringify(data) }),
    connectSync: (id: string, data: { provider: string; email?: string; calendarName?: string; accessToken?: string; refreshToken?: string; syncDirection?: string; busyBlocks?: any[] }) =>
      request<{ success: boolean; externalSync: any; calendar: any }>(`/api/calendars/${id}/sync/connect`, { method: 'POST', body: JSON.stringify(data) }),
    getOAuthStartUrl: (id: string, provider: string) => `/api/calendars/${id}/oauth/start?provider=${encodeURIComponent(provider)}`,
    listCalendars: (id: string) =>
      request<{ calendars: Array<{ id: string; name: string; primary?: boolean }> }>(`/api/calendars/${id}/sync/calendars`),
    syncNow: (id: string) =>
      request<{ success: boolean; calendarId: string; busyBlocksCount: number; lastSyncAt: string }>(`/api/calendars/${id}/sync/now`, { method: 'POST' }),
    disconnectSync: (id: string) =>
      request<{ success: boolean; message: string }>(`/api/calendars/${id}/sync/disconnect`, { method: 'POST' }),
    getSyncStatus: (id: string) =>
      request<{ calendarId: string; externalSync: any; busyBlocksCount: number }>(`/api/calendars/${id}/sync/status`),
    syncBusy: (id: string, busyBlocks: Array<{ start: string; end: string; summary?: string }>) =>
      request<{ success: boolean; calendarId: string; busyBlocksCount: number }>(`/api/calendars/${id}/sync/busy`, { method: 'POST', body: JSON.stringify({ busyBlocks }) }),
  },
  payments: {
    getPublic: (slugOrId: string) => request(`/api/payments/public/${slugOrId}`),
    checkoutPublic: (slugOrId: string, data: { customerName: string; customerEmail: string; customerPhone?: string; billingAddress?: any }) =>
      request(`/api/payments/checkout/${slugOrId}`, { method: 'POST', body: JSON.stringify(data) }),
  },
  workflows: {
    getRuns: () => request('/api/workflows/runs'),
    getPendingApprovals: () => request('/api/workflows/approvals'),
    decideApproval: (runId: string, approvalId: string | undefined, decision: 'approved' | 'rejected') =>
      request(`/api/workflows/runs/${runId}/${decision === 'approved' ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: JSON.stringify({ approvalId, decision }),
      }),
    approveRun: (runId: string, approvalId?: string) =>
      request(`/api/workflows/runs/${runId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approvalId, decision: 'approved' }),
      }),
    rejectRun: (runId: string, approvalId?: string) =>
      request(`/api/workflows/runs/${runId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ approvalId, decision: 'rejected' }),
      }),
    run: (workflowId: string, data: { contactId?: string; payload?: any } = {}) =>
      request(`/api/workflows/${workflowId}/run`, { method: 'POST', body: JSON.stringify(data) }),
    testNode: (workflowId: string, nodeId: string, data: { inputData?: any; contact?: any; payload?: any } = {}) =>
      request(`/api/workflows/${workflowId}/nodes/${nodeId}/test`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    getNodeTimeline: (runId: string) =>
      request(`/api/workflows/runs/${runId}/nodes`),
    tick: (runId: string) =>
      request<{ success: boolean; execution: any }>(`/api/workflows/runs/${runId}/tick`, { method: 'POST' }),
    resumeCallback: (token: string, data: any) =>
      request<{ success: boolean; resumed: boolean; executionId: string; status: string; variables?: any }>(
        `/api/workflows/callbacks/${token}`,
        { method: 'POST', body: JSON.stringify(data) }
      ),
    getOpsMetrics: (params: Record<string, string | undefined> = {}) => {
      const qs = new URLSearchParams(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '') as Array<[string, string]>
      ).toString();
      return request<any>(`/api/workflows/v2/metrics${qs ? `?${qs}` : ''}`);
    },
    listOpsRuns: (params: Record<string, string | number | undefined> = {}) => {
      const qs = new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v !== undefined && v !== '')
          .map(([k, v]) => [k, String(v)])
      ).toString();
      return request<{ items: any[]; total: number; limit: number; offset: number }>(
        `/api/workflows/v2/runs${qs ? `?${qs}` : ''}`
      );
    },
    getOpsRunDetail: (runId: string) =>
      request<any>(`/api/workflows/v2/runs/${runId}`),
    retryRun: (runId: string, data: { reason?: string; confirmSideEffectRetry?: boolean } = {}) =>
      request<any>(`/api/workflows/v2/runs/${runId}/retry`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    cancelRun: (runId: string, data: { reason?: string } = {}) =>
      request<any>(`/api/workflows/v2/runs/${runId}/cancel`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    listDeadLetters: (params: Record<string, string | number | undefined> = {}) => {
      const qs = new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v !== undefined && v !== '')
          .map(([k, v]) => [k, String(v)])
      ).toString();
      return request<{ items: any[]; total: number; limit: number; offset: number }>(
        `/api/workflows/v2/dead-letters${qs ? `?${qs}` : ''}`
      );
    },
    requeueDeadLetter: (runId: string, data: { reason?: string; confirmSideEffectRetry?: boolean } = {}) =>
      request<any>(`/api/workflows/v2/dead-letters/${runId}/requeue`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    recoverStuck: () =>
      request<any>('/api/workflows/v2/operations/recover-stuck', { method: 'POST', body: '{}' }),
    pause: (workflowId: string) =>
      request<any>(`/api/workflows/v2/${workflowId}/pause`, { method: 'POST', body: '{}' }),
    resume: (workflowId: string) =>
      request<any>(`/api/workflows/v2/${workflowId}/resume`, { method: 'POST', body: '{}' }),
  },
  support: {
    getChannelsStatus: () => request<{ channels: any[] }>('/api/support/v2/channels/status'),
    getMetrics: () => request<any>('/api/support/v2/metrics'),
    listConversations: (params: Record<string, string | number | undefined> = {}) => {
      const qs = new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v !== undefined && v !== '')
          .map(([k, v]) => [k, String(v)])
      ).toString();
      return request<{ items: any[]; total: number; limit: number; offset: number }>(
        `/api/support/v2/conversations${qs ? `?${qs}` : ''}`
      );
    },
    getConversation: (id: string) => request<any>(`/api/support/v2/conversations/${id}`),
    assign: (id: string, data: { assignedTo?: string | null; assignedAgentName?: string | null; teamId?: string | null; expectedVersion?: number }) =>
      request<any>(`/api/support/v2/conversations/${id}/assign`, { method: 'POST', body: JSON.stringify(data) }),
    updateLifecycle: (id: string, data: { status?: string; priority?: string; tags?: string[]; expectedVersion?: number }) =>
      request<any>(`/api/support/v2/conversations/${id}/lifecycle`, { method: 'PATCH', body: JSON.stringify(data) }),
    reply: (id: string, data: { body: string; subject?: string; channel?: string; idempotencyKey?: string }) =>
      request<any>(`/api/support/v2/conversations/${id}/reply`, { method: 'POST', body: JSON.stringify(data) }),
    addNote: (id: string, body: string) =>
      request<any>(`/api/support/v2/conversations/${id}/notes`, { method: 'POST', body: JSON.stringify({ body }) }),
    aiSuggest: (id: string, data: { messages?: any[]; contact?: any; aiProcessingConsent?: boolean } = {}) =>
      request<any>(`/api/support/v2/conversations/${id}/ai-suggest`, { method: 'POST', body: JSON.stringify(data) }),
    listTeams: () => request<{ teams: any[] }>('/api/support/v2/teams'),
    listSavedReplies: () => request<{ replies: any[] }>('/api/support/v2/saved-replies'),
    createSavedReply: (data: { title: string; category?: string; scope?: string; body: string }) =>
      request<any>('/api/support/v2/saved-replies', { method: 'POST', body: JSON.stringify(data) }),
    listTickets: () => request<{ tickets: any[] }>('/api/support/v2/tickets'),
    createTicket: (data: { conversationId?: string; contactId?: string; subject: string; description?: string; priority?: string; category?: string }) =>
      request<any>('/api/support/v2/tickets', { method: 'POST', body: JSON.stringify(data) }),
    updateTicket: (id: string, data: { status?: string; priority?: string; resolutionSummary?: string }) =>
      request<any>(`/api/support/v2/tickets/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    getCustomer360: (contactId: string) => request<any>(`/api/support/v2/contacts/${contactId}/360`),
  },
  agency2: {
    getWorkspace: () => request<{ workspace: any }>('/api/agency/v2/workspace'),
    updateWorkspace: (data: any) => request<{ workspace: any }>('/api/agency/v2/workspace', { method: 'PUT', body: JSON.stringify(data) }),
    listLocations: () => request<{ locations: any[] }>('/api/agency/v2/locations'),
    createLocation: (data: { name: string; timezone?: string; phone?: string; email?: string }) =>
      request<{ location: any }>('/api/agency/v2/locations', { method: 'POST', body: JSON.stringify(data) }),
    archiveLocation: (id: string) => request<any>(`/api/agency/v2/locations/${id}/archive`, { method: 'POST', body: '{}' }),
    restoreLocation: (id: string) => request<any>(`/api/agency/v2/locations/${id}/restore`, { method: 'POST', body: '{}' }),
    listTeam: (params: { search?: string; status?: string } = {}) => {
      const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => Boolean(v)) as Array<[string, string]>).toString();
      return request<{ members: any[] }>(`/api/agency/v2/team${qs ? `?${qs}` : ''}`);
    },
    offboardMember: (userId: string) => request<any>(`/api/agency/v2/team/${userId}/offboard`, { method: 'POST', body: '{}' }),
    listInvitations: () => request<{ invitations: any[] }>('/api/agency/v2/invitations'),
    createInvitation: (data: { email: string; role: string; locationIds?: string[] }) =>
      request<any>('/api/agency/v2/invitations', { method: 'POST', body: JSON.stringify(data) }),
    revokeInvitation: (id: string) => request<any>(`/api/agency/v2/invitations/${id}/revoke`, { method: 'POST', body: '{}' }),
    listRoles: () => request<{ builtinRoles: any[]; customRoles: any[]; permissionCatalog: Record<string, string[]> }>('/api/agency/v2/roles'),
    createCustomRole: (data: { name: string; description?: string; scope: 'agency' | 'location'; permissions: string[] }) =>
      request<any>('/api/agency/v2/roles', { method: 'POST', body: JSON.stringify(data) }),
    listSessions: () => request<{ sessions: any[]; mfaNotice?: string }>('/api/agency/v2/sessions'),
    revokeSession: (id: string) => request<any>(`/api/agency/v2/sessions/${id}/revoke`, { method: 'POST', body: '{}' }),
    getOnboarding: () => request<{ onboarding: any }>('/api/agency/v2/onboarding'),
    updateOnboarding: (data: { completedSteps?: string[]; dismissed?: boolean }) =>
      request<{ onboarding: any }>('/api/agency/v2/onboarding', { method: 'PATCH', body: JSON.stringify(data) }),
    getAccessOverview: () => request<{ overview: any; members: any[]; policies: any[] }>('/api/agency/v2/access-management/overview'),
    grantAccessPolicy: (data: { module: string; permission: string; dataScope: string; targetType: 'user' | 'all_active_users'; userIds?: string[]; expiresAt?: string | null; reason?: string }) =>
      request<{ policies: any[] }>('/api/agency/v2/access-management/grants', { method: 'POST', body: JSON.stringify(data) }),
    excludeAccessUsers: (data: { userIds: string[]; module?: string; permission?: string; reason?: string }) =>
      request<{ exclusions: any[] }>('/api/agency/v2/access-management/exclusions', { method: 'POST', body: JSON.stringify(data) }),
    revokeAccessPolicies: (data: { policyIds?: string[]; userIds?: string[]; module?: string; offboardUserId?: string }) =>
      request<any>('/api/agency/v2/access-management/revoke', { method: 'POST', body: JSON.stringify(data) }),
    previewUserAccess: (userId: string, moduleName = 'crm') =>
      request<{ userId: string; module: string; role: string; preview: any[] }>(`/api/agency/v2/access-management/preview?userId=${encodeURIComponent(userId)}&module=${encodeURIComponent(moduleName)}`),
  },
  notifications: {
    list: () => request<{ data: any[] }>('/api/notifications'),
    markRead: (id: string) => request<{ success: boolean; notification: any }>(`/api/notifications/${id}/read`, { method: 'POST' }),
  },
  reviews: {
    getPublic: (locationId: string) => request(`/api/reviews/public/${locationId}`),
    submitPublic: (locationId: string, data: { contactName: string; email?: string; rating: number; text: string; source?: string }) =>
      request(`/api/reviews/submit/${locationId}`, { method: 'POST', body: JSON.stringify(data) }),
    reply: (id: string, reply: string) =>
      request<{ success: boolean; review: any }>(`/api/reviews/${id}/reply`, { method: 'POST', body: JSON.stringify({ reply }) }),
    request: (data: { contactId: string; channel?: string; message?: string; scheduledAt?: string; sendNow?: boolean }) =>
      request<{ success: boolean; request: any }>('/api/reviews/request', { method: 'POST', body: JSON.stringify(data) }),
    sendRequest: (id: string) =>
      request<{ success: boolean; request: any }>(`/api/reviews/requests/${id}/send`, { method: 'POST' }),
  },
  courses: {
    addLesson: (id: string, lesson: { title: string; durationMin?: number; dripDays?: number }) =>
      request<{ success: boolean; lesson: any; course: any }>(`/api/courses/${id}/lessons`, { method: 'POST', body: JSON.stringify(lesson) }),
    updateCurriculum: (id: string, curriculum: any[]) =>
      request<{ success: boolean; course: any }>(`/api/courses/${id}/curriculum`, { method: 'PUT', body: JSON.stringify({ curriculum }) }),
    publish: (id: string, published: boolean) =>
      request<{ success: boolean; course: any }>(`/api/courses/${id}/publish`, { method: 'PUT', body: JSON.stringify({ published }) }),
  },
  agency: {
    getProfile: () => request<{ name: string; email: string; phone: string; website: string; timezone: string; currency: string }>('/api/agency/profile'),
    updateProfile: (data: { name?: string; email?: string; phone?: string; website?: string; timezone?: string; currency?: string }) =>
      request<{ success: boolean; profile: any }>('/api/agency/profile', { method: 'PUT', body: JSON.stringify(data) }),
    getLocations: () => request<{ locations: any[] }>('/api/agency/locations'),
    createLocation: (data: { name: string; address?: string; phone?: string; timezone?: string; industry?: string; ownerEmail?: string; planId?: string; seats?: number; status?: string }) =>
      request('/api/agency/locations', { method: 'POST', body: JSON.stringify(data) }),
    updateLocation: (id: string, data: any) =>
      request(`/api/agency/locations/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteLocation: (id: string) =>
      request(`/api/agency/locations/${id}`, { method: 'DELETE' }),
    getSnapshots: () => request<{ snapshots: any[] }>('/api/agency/snapshots'),
    createSnapshot: (data: { name: string; description?: string; industry?: string; sourceLocationId?: string; includeContacts?: boolean }) =>
      request('/api/agency/snapshots', { method: 'POST', body: JSON.stringify(data) }),
    deploySnapshot: (id: string, targetLocationId: string, options?: { includeContacts?: boolean }) =>
      request(`/api/agency/snapshots/${id}/deploy`, { method: 'POST', body: JSON.stringify({ targetLocationId, ...options }) }),
    restoreSnapshot: (id: string) =>
      request(`/api/agency/snapshots/${id}/restore`, { method: 'POST' }),
    deleteSnapshot: (id: string) =>
      request(`/api/agency/snapshots/${id}`, { method: 'DELETE' }),
    diffSnapshot: (id: string, targetLocationId: string) =>
      request<{ summary: any; diff: any; snapshotName: string; targetLocationName: string }>(`/api/agency/snapshots/${id}/diff/${targetLocationId}`),
    syncSnapshot: (id: string, targetLocationId: string, resources?: string[]) =>
      request(`/api/agency/snapshots/${id}/sync/${targetLocationId}`, { method: 'POST', body: JSON.stringify({ resources }) }),
  },
  dashboard: {
    getStats: () => request('/api/dashboard/stats'),
    getActivity: (limit = 20) => request(`/api/dashboard/activity?limit=${limit}`),
  },
  audit: {
    list: (params?: { q?: string; search?: string; action?: string; actor?: string; limit?: number }) => {
      const q = new URLSearchParams();
      if (params?.q || params?.search) q.set('q', params.q || params.search || '');
      if (params?.action) q.set('action', params.action);
      if (params?.actor) q.set('actor', params.actor);
      if (params?.limit) q.set('limit', String(params.limit));
      const qs = q.toString();
      return request<{ data: any[]; total: number }>(`/api/audit${qs ? `?${qs}` : ''}`);
    },
    exportUrl: (params?: { q?: string; action?: string; actor?: string }) => {
      const q = new URLSearchParams();
      q.set('format', 'csv');
      if (params?.q) q.set('q', params.q);
      if (params?.action) q.set('action', params.action);
      if (params?.actor) q.set('actor', params.actor);
      return `/api/audit?${q.toString()}`;
    },
    clear: () => request('/api/audit', { method: 'DELETE' }),
  },
  websites: {
    list: () => request<{ data: any[] }>('/api/crm/websites'),
    create: (data: any) => request<{ success: boolean; data: any }>('/api/crm/websites', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: any) => request<{ success: boolean; data: any }>(`/api/crm/websites/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => request(`/api/crm/websites/${id}`, { method: 'DELETE' }),
    publish: (id: string) => request<{ success: boolean; published: boolean; status: string; site: any }>(`/api/websites/${id}/publish`, { method: 'POST' }),
    addPage: (id: string, page: any) => request<{ success: boolean; page: any; site: any }>(`/api/websites/${id}/pages`, { method: 'POST', body: JSON.stringify(page) }),
    deletePage: (siteId: string, pageId: string) => request(`/api/websites/${siteId}/pages/${pageId}`, { method: 'DELETE' }),
    updateSymbols: (id: string, symbols: { globalHeader?: any; globalFooter?: any }) =>
      request<{ success: boolean; site: any; globalHeader?: any; globalFooter?: any }>(`/api/websites/${id}/symbols`, {
        method: 'PUT',
        body: JSON.stringify(symbols),
      }),
    getPublic: (slugOrId: string, pageSlug?: string) =>
      request(`/api/websites/public/${encodeURIComponent(slugOrId)}${pageSlug ? `?pageSlug=${encodeURIComponent(pageSlug)}` : ''}`),
    verifyDns: (id: string, domain: string) =>
      request<{
        domain: string;
        siteId: string;
        isConfigured: boolean;
        sslStatus: string;
        records: {
          a: { expected: string; found: string[]; valid: boolean };
          cname: { expected: string; found: string[]; valid: boolean };
          txt: { expected: string; found: string[]; valid: boolean };
        };
        instructions: { typeA: string; typeCname: string; typeTxt: string };
        message: string;
      }>(`/api/websites/${id}/verify-dns`, {
        method: 'POST',
        body: JSON.stringify({ domain }),
      }),
    exportPack: (id: string) =>
      request<{
        success: boolean;
        siteName: string;
        siteDomain: string;
        pageCount: number;
        pages: Array<{ fileName: string; content: string }>;
        instructions: string;
      }>(`/api/websites/${id}/export-pack`),
    submitInquiry: (
      slugOrId: string,
      data: {
        firstName: string;
        lastName?: string;
        email: string;
        phone?: string;
        company?: string;
        message?: string;
        pageSlug?: string;
      }
    ) =>
      request<{ success: boolean; contactId: string }>(`/api/websites/optin/${encodeURIComponent(slugOrId)}`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  campaigns: {
    send: (id: string) => request(`/api/campaigns/${id}/send`, { method: 'POST' }),
    testSend: (id: string, data: { recipient: string; subject?: string; channel?: string; blocks?: any[] }) =>
      request<{ success: boolean; message: string; recipient: string; deliveredAt: string }>(`/api/campaigns/${id}/test-send`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  conversations: {
    sendMessage: (id: string, data: { content: string; channel?: string; subject?: string }) =>
      request(`/api/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify(data) }),
  },
  social: {
    publish: (id: string) => request(`/api/social/publish/${id}`, { method: 'POST' }),
  },
  opportunities: {
    updateStage: (id: string, stage: string, stageId?: string) =>
      request(`/api/crm/opportunities/${id}`, { method: 'PUT', body: JSON.stringify({ stage, stageId }) }),
  },
  links: {
    click: (slug: string, contactId?: string) =>
      request(`/api/links/click/${slug}${contactId ? `?contactId=${encodeURIComponent(contactId)}` : ''}`),
  },
  documents: {
    sign: (id: string, signerName?: string, signatureData?: string) =>
      request(`/api/documents/${id}/sign`, { method: 'POST', body: JSON.stringify({ signerName, signatureData }) }),
  },
  subscriptions: {
    list: () => request<{ data: any[] }>('/api/subscriptions'),
    create: (data: { contactId: string; plan: string; amount: number; interval?: 'month' | 'year'; status?: string; renewsAt?: string }) =>
      request<{ success: boolean; subscription: any }>('/api/subscriptions', { method: 'POST', body: JSON.stringify(data) }),
    cancel: (id: string) => request<{ success: boolean; subscription: any }>(`/api/subscriptions/${id}/cancel`, { method: 'POST' }),
    resume: (id: string) => request<{ success: boolean; subscription: any }>(`/api/subscriptions/${id}/resume`, { method: 'POST' }),
  },
  memberships: {
    enroll: (courseId: string, contactId: string) =>
      request('/api/memberships/enroll', { method: 'POST', body: JSON.stringify({ courseId, contactId }) }),
  },
  affiliates: {
    track: (code: string, amount: number) =>
      request(`/api/affiliates/track/${code}`, { method: 'POST', body: JSON.stringify({ amount }) }),
    settlePayout: (id: string, amount?: number) =>
      request<{ success: boolean; affiliate: any; paidAmount: number; invoiceId: string }>(
        `/api/affiliates/${id}/payout`,
        { method: 'POST', body: JSON.stringify({ amount }) }
      ),
    getPayoutReport: () =>
      request<{ totalPartners: number; activePartners: number; totalUnpaid: number; totalConversions: number; partners: any[] }>(
        '/api/affiliates/payout-report'
      ),
  },
  funnels: {
    getPublic: (slugOrId: string, pageSlug?: string) =>
      request<{ id: string; name: string; kind: string; published: boolean; visits: number; optins: number; pages: any[]; checkout: any }>(
        `/api/funnels/public/${slugOrId}${pageSlug ? `?pageSlug=${encodeURIComponent(pageSlug)}` : ''}`
      ),
    optin: (slugOrId: string, data: { firstName?: string; lastName?: string; email?: string; phone?: string; company?: string; pageSlug?: string; bumpAccepted?: boolean }) =>
      request(`/api/funnels/optin/${slugOrId}`, { method: 'POST', body: JSON.stringify(data) }),
    oneClickUpsell: (data: { orderId: string; paymentToken: string; upsellItem?: { id?: string; name: string; price: number } }) =>
      request<{ success: boolean; upsellGranted: boolean; order: any; payment: any }>('/api/funnels/checkout/one-click-upsell', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  customValues: {
    resolve: (text: string, contactId?: string) =>
      request<{ resolvedText: string; tokensResolved: number }>('/api/custom-values/resolve', {
        method: 'POST',
        body: JSON.stringify({ text, contactId })
      }),
  },
  calls: {
    setHandled: (id: string, handled = true) =>
      request(`/api/calls/handled/${id}`, { method: 'PUT', body: JSON.stringify({ handled }) }),
  },
  telephony: {
    getStatus: () =>
      request<{
        configured: boolean;
        provider: string;
        status: string;
        callerId: string | null;
        liveDispatchReady: boolean;
        sandboxAvailable: boolean;
        message: string;
      }>('/api/telephony/status'),
    getA2PStatus: () => request<any>('/api/telephony/a2p/status'),
    registerA2P: (data: any) => request('/api/telephony/a2p/register', { method: 'POST', body: JSON.stringify(data) }),
    getToken: () =>
      request<{ token: string; identity: string; fromNumber: string; iceServers: any[]; expiresAt: string; configured?: boolean }>(
        '/api/telephony/token',
        { method: 'POST' }
      ),
    startCall: (data: { to: string; from?: string; contactId?: string; notes?: string; mode?: 'live' | 'sandbox' }) =>
      request<{ success: boolean; call: any; carrierConfigured?: boolean; mode?: string; notice?: string }>('/api/telephony/call/start', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    endCall: (id: string, data?: { outcome?: 'completed' | 'missed' | 'voicemail'; durationSec?: number; notes?: string }) =>
      request<{ success: boolean; call: any }>(`/api/telephony/call/${id}/end`, {
        method: 'POST',
        body: JSON.stringify(data || {}),
      }),
    sendDtmf: (id: string, digit: string) =>
      request<{ success: boolean; dtmfLog: any[] }>(`/api/telephony/call/${id}/dtmf`, {
        method: 'POST',
        body: JSON.stringify({ digit }),
      }),
    sendSms: (data: { to: string; message: string; contactId?: string }) =>
      request<{ success: boolean; messageId?: string }>('/api/telephony/sms/send', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  coupons: {
    validate: (code: string, subtotal?: number, agencyId?: string) =>
      request<{ valid: boolean; coupon?: any; discount?: number; newTotal?: number; error?: string }>(
        '/api/coupons/validate',
        { method: 'POST', body: JSON.stringify({ code, subtotal, agencyId }) }
      ),
  },
  smartLists: {
    evaluate: (id: string) =>
      request<{ list: any; count: number; contacts: any[] }>(`/api/crm/smart-lists/${id}/evaluate`),
  },
  reporting: {
    getOverview: () =>
      request<{ metrics: { revenue: number; pipeline: number; dealsWon: number; contacts: number; appointmentShowRate: number }; sources: Record<string, number>; timeline: any[]; campaignsCount: number }>('/api/reporting/overview'),
  },
  media: {
    list: () => request<{ assets: any[]; persistence: { mode: string; available: boolean } }>('/api/media'),
    upload: (data: { name?: string; folder?: string; kind?: string; mimeType?: string; sizeKb?: number; data?: string }) =>
      request<{ success: boolean; asset: any }>('/api/media/upload', { method: 'POST', body: JSON.stringify(data) }),
    delete: (id: string) => request<{ success: boolean; asset: any }>(`/api/media/${id}`, { method: 'DELETE' }),
    getFileUrl: (id: string) => `/api/media/file/${id}`,
  },
  blogs: {
    getPublic: (slug: string) => request<any>(`/api/blogs/public/${slug}`),
    publish: (id: string) => request<{ success: boolean; blog: any }>(`/api/blogs/publish/${id}`, { method: 'PUT' }),
  },
  qr: {
    getSvgUrl: (id: string) => `/api/qr/${id}.svg`,
    scan: (id: string, redirect = false) =>
      request<{ success: boolean; id: string; name: string; target: string; scans: number }>(
        `/api/qr/${id}/scan${redirect ? '?redirect=true' : ''}`
      ),
  },
  snippets: {
    use: (id: string, contactId?: string) =>
      request<{ success: boolean; snippetId: string; uses: number; resolvedBody: string; resolvedSubject?: string; tokensResolved: number }>(
        `/api/snippets/${id}/use`,
        { method: 'POST', body: JSON.stringify({ contactId }) }
      ),
  },
  templates: {
    use: (id: string, contactId?: string) =>
      request<{ success: boolean; templateId: string; uses: number; resolvedBody: string; resolvedSubject: string; tokensResolved: number }>(
        `/api/templates/${id}/use`,
        { method: 'POST', body: JSON.stringify({ contactId }) }
      ),
  },
  portal: {
    getSummary: (contactId: string) =>
      request<{ contact: any; invoices: any[]; courses: any[]; documents: any[]; appointments: any[] }>(
        `/api/portal/summary/${contactId}`
      ),
    toggleAccess: (contactId: string, portalAccess = true) =>
      request<{ success: boolean; contactId: string; portalAccess: boolean }>(
        `/api/crm/contacts/${contactId}/portal-access`,
        { method: 'PUT', body: JSON.stringify({ portalAccess }) }
      ),
    payInvoice: (invoiceId: string, paymentMethod = 'card') =>
      request<{ success: boolean; invoice: any; order: any }>(
        `/api/portal/invoices/${invoiceId}/pay`,
        { method: 'POST', body: JSON.stringify({ paymentMethod }) }
      ),
    updateCourseProgress: (contactId: string, courseId: string, progress: number) =>
      request<{ success: boolean; enrollment: any }>(
        `/api/portal/courses/${courseId}/progress`,
        { method: 'POST', body: JSON.stringify({ contactId, progress }) }
      ),
  },
  team: {
    list: () => request<{ team: any[] }>('/api/agency/team'),
    invite: (data: { name: string; email: string; role?: 'admin' | 'user'; phone?: string }) =>
      request<{ success: boolean; member: any }>('/api/agency/team/invite', { method: 'POST', body: JSON.stringify(data) }),
    updateRole: (id: string, role: 'admin' | 'user') =>
      request<{ success: boolean; member: any }>(`/api/agency/team/${id}/role`, { method: 'PUT', body: JSON.stringify({ role }) }),
    delete: (id: string) =>
      request<{ success: boolean; member?: any; id?: string }>(`/api/agency/team/${id}`, { method: 'DELETE' }),
  },
  copilot: {
    chat: (data: { message: string; sessionId?: string; activeModule?: string; tools?: any[] }) =>
      request('/api/copilot/chat', { method: 'POST', body: JSON.stringify(data) }),
    getProposals: () => request<{ data: any[] }>('/api/copilot/proposals'),
    approveProposal: (id: string) =>
      request<{ success: boolean; proposal: any; execution: { status: 'not_executed'; code: string; message: string } }>(`/api/copilot/proposals/${id}/approve`, { method: 'POST' }),
    executeProposal: (id: string) =>
      request<{ success: boolean; proposal: any; receipt: any }>(`/api/copilot/proposals/${id}/execute`, { method: 'POST' }),
    rejectProposal: (id: string) =>
      request<{ success: boolean; proposal: any }>(`/api/copilot/proposals/${id}/reject`, { method: 'POST' }),
    stream: (message: string, onDelta: (delta: string) => void, onComplete: () => void) => {
      const eventSource = new EventSource(`/api/copilot/stream?message=${encodeURIComponent(message)}`, {
        withCredentials: true
      });
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.delta) onDelta(data.delta);
          if (data.done) {
            eventSource.close();
            onComplete();
          }
        } catch (err) {
          console.error('Error parsing SSE delta:', err);
        }
      };
      eventSource.onerror = (err) => {
        console.error('SSE Error:', err);
        eventSource.close();
        onComplete();
      };
      return () => eventSource.close();
    }
  },
  platform: {
    getPlans: () => request<{ data: any[] }>('/api/platform/plans'),
    getEntitlements: () => request<any>('/api/platform/entitlements'),
    getUsage: () => request<any>('/api/platform/usage'),
    getProviderCatalog: () => request<{ data: any[] }>('/api/platform/providers'),
    getConnections: () => request<{ data: any[] }>('/api/platform/connections'),
    createConnection: (data: { providerKey: string; secretRef: string; label?: string; config?: Record<string, string> }) =>
      request<{ success: boolean; connection: any }>('/api/platform/connections', { method: 'POST', body: JSON.stringify(data) }),
    verifyConnection: (id: string) =>
      request<{ error?: string; code?: string; connection?: any }>(`/api/platform/connections/${id}/verify`, { method: 'POST' }),
    revokeConnection: (id: string) =>
      request<{ success: boolean; connection: any }>(`/api/platform/connections/${id}/revoke`, { method: 'POST' }),
    listConsents: (contactId?: string) =>
      request<{ data: any[] }>(`/api/platform/consents${contactId ? `?contactId=${encodeURIComponent(contactId)}` : ''}`),
    recordConsent: (data: { contactId: string; channel: 'email' | 'sms' | 'whatsapp'; purpose: 'transactional' | 'marketing' | 'appointment' | 'review_request'; status: 'granted' | 'revoked'; source?: 'web_form' | 'api' | 'keyword_opt_out' | 'manual' | 'import'; proofRef?: string }) =>
      request<{ success: boolean; consent: any }>('/api/platform/consents', { method: 'POST', body: JSON.stringify(data) }),
    revokeConsent: (id: string) =>
      request<{ success: boolean; consent: any }>(`/api/platform/consents/${id}/revoke`, { method: 'POST' }),
  },
  integrations: {
    list: () => request<{ integrations: any[] }>('/api/integrations'),
    connect: (id: string, data: any = {}) =>
      request<{ success: boolean; integration: any }>(`/api/integrations/${id}/connect`, { method: 'POST', body: JSON.stringify(data) }),
    disconnect: (id: string) =>
      request<{ success: boolean; integration: any }>(`/api/integrations/${id}/disconnect`, { method: 'POST' }),
    test: (id: string) =>
      request<{ success: boolean; latencyMs: number; message: string }>(`/api/integrations/${id}/test`, { method: 'POST' }),
  },
  zapier: {
    getAuth: () => request<{ valid: boolean; scopes: string[]; tenantId: string; agencyName: string }>('/api/v1/zapier/auth/me'),
    getSamples: (event: string) => request<any[]>(`/api/v1/zapier/samples/${encodeURIComponent(event)}`),
    getAppDefinition: () => request<any>('/api/v1/zapier/app-definition'),
    getSubscriptions: () => request<{ success: boolean; subscriptions: any[] }>('/api/v1/zapier/hooks'),
    subscribeHook: (data: { target_url: string; event: string }) => request<any>('/api/v1/zapier/hooks/subscribe', { method: 'POST', body: JSON.stringify(data) }),
    unsubscribeHook: (subscription_id: string) => request<any>('/api/v1/zapier/hooks/unsubscribe', { method: 'DELETE', body: JSON.stringify({ subscription_id }) }),
    testHook: (targetUrl: string, event: string) => request<any>('/api/v1/zapier/hooks/test', { method: 'POST', body: JSON.stringify({ targetUrl, event }) }),
    getDeliveries: () => request<{ success: boolean; deliveries: any[] }>('/api/v1/zapier/deliveries'),
    executeAction: (actionKey: string, data: any) => request<any>(`/api/v1/zapier/actions/${actionKey}`, { method: 'POST', body: JSON.stringify(data) }),
    executeSearch: (searchKey: string, query: any) => request<any>(`/api/v1/zapier/searches/${searchKey}`, { method: 'POST', body: JSON.stringify({ query }) }),
    pollEvents: (event: string) => request<any[]>(`/api/v1/zapier/polls/${encodeURIComponent(event)}`)
  },
  aiTrainer: {
    getConfig: () => request<{ config: any }>('/api/ai/config'),
    updateConfig: (config: any) =>
      request<{ success: boolean; config: any }>('/api/ai/config', { method: 'PUT', body: JSON.stringify(config) }),
    getKnowledge: () => request<{ documents: any[] }>('/api/ai/knowledge'),
    addKnowledge: (data: { title: string; content: string; type?: string }) =>
      request<{ success: boolean; document: any }>('/api/ai/knowledge', { method: 'POST', body: JSON.stringify(data) }),
    deleteKnowledge: (id: string) =>
      request<{ success: boolean; deletedId: string }>(`/api/ai/knowledge/${id}`, { method: 'DELETE' }),
    testQuery: (query: string) =>
      request<{ query: string; answer: string; sources: any[] }>('/api/ai/test', { method: 'POST', body: JSON.stringify({ query }) }),
  },
  developers: {
    getKeys: () => request<{ keys: any[] }>('/api/developers/keys'),
    createKey: (data: { label: string; scopes?: string[] }) =>
      request<{ success: boolean; key: any }>('/api/developers/keys', { method: 'POST', body: JSON.stringify(data) }),
    revokeKey: (id: string) =>
      request<{ success: boolean; revokedId: string }>(`/api/developers/keys/${id}`, { method: 'DELETE' }),
    getWebhooks: () => request<{ webhooks: any[] }>('/api/developers/webhooks'),
    createWebhook: (data: { url: string; events?: string[]; secret?: string }) =>
      request<{ success: boolean; webhook: any }>('/api/developers/webhooks', { method: 'POST', body: JSON.stringify(data) }),
    deleteWebhook: (id: string) =>
      request<{ success: boolean; deletedId: string }>(`/api/developers/webhooks/${id}`, { method: 'DELETE' }),
    testWebhook: (id: string) =>
      request<{ success: boolean; delivery: any }>(`/api/developers/webhooks/${id}/test`, { method: 'POST' }),
    getDeliveries: () => request<{ deliveries: any[] }>('/api/developers/webhooks/deliveries'),
  },
  branding: {
    get: () => request<{ branding: any }>('/api/agency/branding'),
    update: (data: any) =>
      request<{ success: boolean; branding: any }>('/api/agency/branding', { method: 'PUT', body: JSON.stringify(data) }),
    verifyDomain: (customDomain?: string) =>
      request<{ success: boolean; branding: any; message: string }>('/api/agency/branding/verify-domain', {
        method: 'POST',
        body: JSON.stringify({ customDomain }),
      }),
    verifyEmail: () =>
      request<{ success: boolean; branding: any; message: string }>('/api/agency/branding/verify-email', { method: 'POST' }),
  },
  billing: {
    getStripeStatus: () =>
      request<{ provider: string; mode: string; status: string; chargesEnabled: boolean; payoutsEnabled: boolean; stripeAccountId: string | null }>('/api/payments/stripe/status'),
    getInvoicePdfUrl: (invoiceId: string) => `/api/invoices/${encodeURIComponent(invoiceId)}/pdf`,
    scheduleDunning: (data: { invoiceId: string; attemptNumber?: number; failureCode?: string }) =>
      request('/api/payments/dunning/schedule', { method: 'POST', body: JSON.stringify(data) }),
  }
};
