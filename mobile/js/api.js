// Same Apps Script address as the live app
const API_URL = 'https://script.google.com/macros/s/AKfycbzIya1QIjL_pg9jO5uw9iKEEbRlD9qSdnN734cgyPIpMqazCNZ0BL8U2SwByyBoXcxRuw/exec';

// "smpp." keeps this app's sign-in and data apart from the live app on the same address
const LS = { token: 'smpp.token', user: 'smpp.user' };

let pendingRequests = 0;

function setLoading(on) {
  pendingRequests = Math.max(0, pendingRequests + (on ? 1 : -1));
  document.getElementById('loader').classList.toggle('hidden', pendingRequests === 0);
}

/* One request to the server, without the loading screen.
   Errors carry: answered (the server replied) and auth (the sign-in has expired). */
async function serverCall(action, payload = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 60000);
  let data;
  try {
    const res = await fetch(API_URL, {
      method: 'POST', signal: ctl.signal,
      // text/plain avoids a CORS preflight, which Apps Script cannot answer
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: localStorage.getItem(LS.token), ...payload })
    });
    data = await res.json();
  } catch (e) {
    throw new Error('Could not reach the server. Check your internet connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  if (!data.ok) {
    const auth = data.error === 'SESSION_EXPIRED';
    throw Object.assign(new Error(auth ? 'Please log in again.' : data.error || 'Something went wrong.'), { answered: true, auth });
  }
  return data;
}

/* Sign-in and the teacher dashboard: shows the loading screen and needs a connection */
async function api(action, payload = {}) {
  setLoading(true);
  try {
    return await serverCall(action, payload);
  } catch (err) {
    if (err.auth && state.user && state.user.role === 'teacher') logoutLocal();
    throw err;
  } finally {
    setLoading(false);
  }
}
