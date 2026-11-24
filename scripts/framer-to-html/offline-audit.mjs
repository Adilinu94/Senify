export function summarizeAudit({ origin, requests, consoleErrors = [], pageErrors = [], requestFailed = [] }) {
  const externalRequests = requests.filter((request) => {
    try { return new URL(request).origin !== origin; } catch { return true; }
  });
  return {
    requestCount: requests.length,
    externalRequests,
    consoleErrors,
    pageErrors,
    requestFailed,
    pass: externalRequests.length === 0 && consoleErrors.length === 0 && pageErrors.length === 0 && requestFailed.length === 0,
  };
}
