// Paste your Apps Script Web app URL here (ends with /exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbzIya1QIjL_pg9jO5uw9iKEEbRlD9qSdnN734cgyPIpMqazCNZ0BL8U2SwByyBoXcxRuw/exec.';

let pendingRequests = 0;

function setLoading(on) {
  pendingRequests = Math.max(0, pendingRequests + (on ? 1 : -1));
  document.getElementById('loader').classList.toggle('hidden', pendingRequests === 0);
}

async function api(action, payload = {}) {
  setLoading(true);
  try {
    const token = localStorage.getItem('vet_token');
    const res = await fetch(API_URL, {
      method: 'POST',
      // text/plain avoids a CORS preflight, which Apps Script cannot answer
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token, ...payload })
    });
    const data = await res.json();
    if (!data.ok) {
      if (data.error === 'SESSION_EXPIRED') {
        logoutLocal();
        throw new Error('Please log in again.');
      }
      throw new Error(data.error || 'Something went wrong.');
    }
    return data;
  } finally {
    setLoading(false);
  }
}
