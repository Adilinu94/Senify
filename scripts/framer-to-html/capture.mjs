/* global fetch */
export async function captureSource({ url, fetchImpl = fetch }) {
  const response = await fetchImpl(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`SSR-Abruf fehlgeschlagen: ${response.status}`);
  return {
    html: await response.text(),
    finalUrl: response.url || url,
  };
}
