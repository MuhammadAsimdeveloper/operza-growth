const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/i;

export function normaliseEmailDomain(value) {
  const domain = String(value || '').trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain) || domain.includes('..')) {
    throw Object.assign(new Error('Enter a valid fully qualified email domain.'), { code: 'INVALID_EMAIL_DOMAIN' });
  }
  return domain;
}

export function normaliseDnsAuthRecords(domainInput, inputs) {
  const domain = normaliseEmailDomain(domainInput);
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 20) {
    throw Object.assign(new Error('Add between 1 and 20 DNS authentication records.'), { code: 'INVALID_EMAIL_DNS_RECORDS' });
  }
  const records = [];
  const seen = new Set();
  for (const [index, input] of inputs.entries()) {
    const type = String(input?.type || '').trim().toUpperCase();
    if (!['TXT', 'CNAME'].includes(type)) {
      throw Object.assign(new Error('Record ' + (index + 1) + ' must be TXT or CNAME.'), { code: 'INVALID_EMAIL_DNS_RECORD_TYPE' });
    }
    const hostInput = String(input?.host || '').trim().toLowerCase();
    const host = hostInput === '@' || hostInput === domain
      ? domain
      : hostInput.endsWith('.' + domain)
        ? hostInput
        : hostInput + '.' + domain;
    if (!DOMAIN_RE.test(host) || !(host === domain || host.endsWith('.' + domain))) {
      throw Object.assign(new Error('Record ' + (index + 1) + ' has an invalid hostname.'), { code: 'INVALID_EMAIL_DNS_HOST' });
    }
    const expectedValue = String(input?.value || '').trim();
    if (!expectedValue || expectedValue.length > 1000 || /[\r\n]/.test(expectedValue)) {
      throw Object.assign(new Error('Record ' + (index + 1) + ' must contain a valid expected DNS value.'), { code: 'INVALID_EMAIL_DNS_VALUE' });
    }
    const key = type + ':' + host;
    if (seen.has(key)) {
      throw Object.assign(new Error('Duplicate DNS record: ' + host), { code: 'DUPLICATE_EMAIL_DNS_RECORD' });
    }
    seen.add(key);
    records.push({ type, host, expectedValue });
  }
  return records;
}

export async function verifyEmailAuthDnsRecords(records, { resolveTxt, resolveCname } = {}) {
  if (typeof resolveTxt !== 'function' || typeof resolveCname !== 'function') {
    return {
      verified: false,
      unavailable: true,
      observedRecords: [],
      error: 'DNS resolver is unavailable.'
    };
  }
  const observedRecords = [];
  let allMatch = true;
  for (const record of Array.isArray(records) ? records : []) {
    try {
      const observed = record.type === 'TXT'
        ? (await resolveTxt(record.host)).map((parts) => Array.isArray(parts) ? parts.join('') : String(parts))
        : await resolveCname(record.host);
      const values = (Array.isArray(observed) ? observed : [observed]).map((value) => String(value).trim());
      const matched = values.some((value) =>
        value.replace(/\.$/, '').toLowerCase() === String(record.expectedValue).replace(/\.$/, '').toLowerCase()
      );
      allMatch &&= matched;
      observedRecords.push({
        type: record.type,
        host: record.host,
        matched,
        values: values.slice(0, 10).map((value) => value.slice(0, 1000))
      });
    } catch (error) {
      allMatch = false;
      observedRecords.push({
        type: record.type,
        host: record.host,
        matched: false,
        values: [],
        error: String(error?.code || error?.message || 'DNS_LOOKUP_FAILED').slice(0, 100)
      });
    }
  }
  return { verified: records.length > 0 && allMatch, unavailable: false, observedRecords };
}
