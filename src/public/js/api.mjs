export async function apiRequest(path, { method = 'GET', body = null } = {}) {
  const headers = {
    'X-Requested-With': 'hella.fast'
  };
  const opts = {
    method,
    headers,
    credentials: 'same-origin'
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(path, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { error: `HTTP ${res.status}` };
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
